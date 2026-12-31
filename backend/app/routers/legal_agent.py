import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.audit import log_audit
from app.config import GEMINI_API_KEY, OPENAI_API_KEY, SERPER_API_KEY, TAVILY_API_KEY
from app.deps import get_current_user, get_db
from app.models import User
from app.services.legal_agent import LegalState, build_legal_agent_graph
from app.services.vector_store import is_qdrant_configured

router = APIRouter(prefix="/api/legal-agent", tags=["legal-agent"])


class LegalAgentRequest(BaseModel):
    query: str = Field(default="", max_length=10000)
    case_facts: str = Field(min_length=10, max_length=250000)
    law_branch: str = Field(default="Genel", max_length=80)
    client_role: str = Field(default="Davacı / Müvekkil", max_length=120)
    goal: str = Field(
        default="bozma_analizi",
        pattern="^(bozma_analizi|istinaf_dilekcesi|temyiz_dilekcesi|dilekce_taslagi|karsi_analiz)$",
    )
    use_web_search: bool = True
    include_petitions: bool = True
    source_categories: list[str] = Field(default_factory=lambda: ["mevzuat", "doktrin", "makale", "ictihat"])
    extra_mask_names: list[str] = Field(default_factory=list)


def _initial_state(payload: LegalAgentRequest) -> LegalState:
    return {
        "query": payload.query.strip() or payload.case_facts[:240],
        "case_facts": payload.case_facts.strip(),
        "law_branch": payload.law_branch.strip() or "Genel",
        "client_role": payload.client_role.strip() or "Müvekkil",
        "goal": payload.goal,
        "use_web_search": payload.use_web_search,
        "include_petitions": payload.include_petitions,
        "source_categories": payload.source_categories,
        "extra_mask_names": payload.extra_mask_names,
    }


@router.get("/status")
def agent_status(_user: User = Depends(get_current_user)):
    return {
        "langgraph_ready": True,
        "vector_store": "Qdrant Cloud + Yerel BM25" if is_qdrant_configured() else "Yerel Hibrit BM25 + Madde Eşleştirme",
        "web_search_mode": (
            "Tavily (Canlı Anonim)"
            if TAVILY_API_KEY
            else ("Serper (Canlı Anonim)" if SERPER_API_KEY else "DuckDuckGo Canlı Anonim Hukuk Araması + Portal")
        ),
        "llm_mode": (
            "Gemini API + Pro Köprü"
            if GEMINI_API_KEY
            else ("OpenAI API + Pro Köprü" if OPENAI_API_KEY else "Yerel Bozma Analizi + Pro Köprü (0 TL)")
        ),
    }


@router.post("/run")
async def run_legal_agent(
    payload: LegalAgentRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    agent = build_legal_agent_graph(db, current_user)
    final_state = await agent.ainvoke(_initial_state(payload))

    log_audit(
        db,
        action="LEGAL_AGENT_RUN",
        user=current_user,
        target_type="legal_agent",
        request=request,
        details={
            "goal": payload.goal,
            "bozma_count": len(final_state.get("bozma_warnings", [])),
            "selected_refs": len(final_state.get("selected_refs", [])),
            "citation_safe": final_state.get("citation_audit", {}).get("is_safe", True),
        },
    )
    return final_state


@router.post("/stream")
async def stream_legal_agent(
    payload: LegalAgentRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Ücretsiz hostingde sunucu zaman aşımını önlemek ve her LangGraph düğümünün
    ilerlemesini canlı göstermek için Server-Sent Events (SSE) akışı döndürür.
    """
    agent = build_legal_agent_graph(db, current_user)
    init_state = _initial_state(payload)

    node_labels = {
        "analyze_case": "1/6 Olay & Bozma Sebebi Taraması",
        "retrieve_local": "2/6 Yerel Arşiv, Kanun & İçtihat Taraması",
        "search_web_legal": "3/6 Anonim Web & Portal Sorgulaması",
        "reason_and_filter": "4/6 Akıl Yürütme, Çelişki & Kaynak Elemesi",
        "draft_petition": "5/6 Dilekçe Taslağı & Pro Köprü Derleme",
        "verify_citations": "6/6 Hukuki Atıf Güvenliği Doğrulaması",
    }

    async def event_generator():
        accumulated: dict = dict(init_state)
        try:
            async for chunk in agent.astream(init_state, stream_mode="updates"):
                for node_name, update in chunk.items():
                    if isinstance(update, dict):
                        accumulated.update(update)
                    event = {
                        "type": "step",
                        "node": node_name,
                        "label": node_labels.get(node_name, node_name),
                        "summary": (update.get("step_log") or [""])[-1] if isinstance(update, dict) else "",
                    }
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

            log_audit(
                db,
                action="LEGAL_AGENT_STREAM",
                user=current_user,
                target_type="legal_agent",
                request=request,
                details={
                    "goal": payload.goal,
                    "bozma_count": len(accumulated.get("bozma_warnings", [])),
                    "selected_refs": len(accumulated.get("selected_refs", [])),
                },
            )
            yield f"data: {json.dumps({'type': 'complete', 'result': accumulated}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
