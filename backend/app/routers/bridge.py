from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.audit import log_audit
from app.deps import get_current_user, get_db
from app.models import User
from app.services.rag_service import build_rag_system_prompt, retrieve_dual_rag_context

router = APIRouter(prefix="/api/bridge", tags=["bridge"])

TASK_PRESET_INSTRUCTIONS: dict[str, str] = {
    "draft": (
        "GÖREV: Aşağıdaki olay özeti, ofisimizin geçmiş benzer dilekçeleri ve seçili kanun/doktrin kaynakları "
        "doğrultusunda doğrudan UYAP'a aktarılabilecek eksiksiz, resmi Türk hukuk dilinde bir dilekçe taslağı yaz."
    ),
    "strengthen": (
        "GÖREV: Editördeki mevcut dilekçe metnini yüklediğimiz mevzuat maddeleri, doktrin görüşleri ve geçmiş ofis "
        "argümanlarıyla güçlendir; eksik hukuki gerekçeleri tamamla ve atıfları madde/sayfa numarasıyla belirt."
    ),
    "counter": (
        "GÖREV: Aşağıda paylaşılan karşı taraf iddialarını madde madde çürüt; ofis arşivimizdeki benzer savunmaları "
        "ve seçili mevzuat/doktrin kaynaklarını kullanarak güçlü bir cevap/savunma bölümü hazırla."
    ),
    "review": (
        "GÖREV: Mevcut dilekçe metnini usul kuralları (HMK/CMK/İYUK), görev-yetki, zamanaşımı, dil/üslup ve "
        "Sonuç-İstem bütünlüğü açısından denetle; düzeltilmiş nihai metni ver."
    ),
}


class BridgeCompileRequest(BaseModel):
    instruction: str = Field(min_length=2, max_length=15000)
    task_preset: str = Field(default="draft")
    draft_content: str = ""
    include_petitions: bool = True
    source_categories: list[str] = Field(default_factory=lambda: ["mevzuat", "doktrin", "makale", "ictihat"])
    pinned_doc_ids: list[str] = Field(default_factory=list)


@router.post("/compile-prompt")
def compile_bridge_prompt(
    payload: BridgeCompileRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Ofis Dilekçe Arşivi ve Kaynak Kütüphanesini (TCK, CMK, Doktrin, Makale, Emsal) tarar
    ve Gemini Pro / Antigravity'ye tek tıkla yapıştırılacak hazır hukuk paketini üretir.
    """
    rag_query = f"{payload.instruction}\n{payload.draft_content[:500]}"
    context_items = retrieve_dual_rag_context(
        db=db,
        user=current_user,
        query=rag_query,
        include_petitions=payload.include_petitions,
        source_categories=payload.source_categories,
        pinned_doc_ids=payload.pinned_doc_ids,
        max_chunks=8,
    )

    system_block = build_rag_system_prompt(context_items, payload.draft_content)
    preset_line = TASK_PRESET_INSTRUCTIONS.get(payload.task_preset, "")

    sections = [
        "=== ATAHUKUK — HUKUKİ ÇALIŞMA PAKETİ ===",
        system_block,
    ]
    if preset_line:
        sections.append(f"\n=== SEÇİLİ GÖREV ŞABLONU ===\n{preset_line}")
    sections.append(f"\n=== TALİMAT / OLAY ÖZETİ ===\n{payload.instruction}")
    sections.append(
        "\n=== ÇIKTI FORMATI ===\n"
        "Yanıtı doğrudan UYAP Dilekçe Editörüne yapıştırılabilecek temiz, profesyonel düz metin dilekçe "
        "biçiminde üret. Verilen kaynaklar dışında asla uydurma Yargıtay Esas/Karar numarası yazma."
    )

    compiled_prompt = "\n".join(sections)

    log_audit(
        db,
        action="BRIDGE_COMPILE",
        user=current_user,
        target_type="bridge",
        request=request,
        details={
            "task_preset": payload.task_preset,
            "citations_count": len(context_items),
            "prompt_chars": len(compiled_prompt),
        },
    )

    return {
        "compiled_prompt": compiled_prompt,
        "char_count": len(compiled_prompt),
        "estimated_tokens": max(1, len(compiled_prompt) // 4),
        "citations": [
            {
                "ref_tag": c.ref_tag,
                "doc_id": c.doc_id,
                "title": c.title,
                "library_type": c.library_type,
                "source_category": c.source_category,
                "law_branch": c.law_branch,
                "location_ref": c.location_ref,
                "excerpt": c.excerpt[:380] + ("..." if len(c.excerpt) > 380 else ""),
                "score": c.score,
            }
            for c in context_items
        ],
    }
