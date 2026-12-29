import json
import re

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.audit import log_audit
from app.deps import get_current_user, get_db
from app.models import Precedent, User
from app.services.doc_parser import parse_document_bytes
from app.services.precedent_service import extract_precedent_metadata, generate_portal_queries
from app.services.text_utils import extract_snippet, turkish_normalize

router = APIRouter(prefix="/api/precedents", tags=["precedents"])


class ParsePreviewRequest(BaseModel):
    full_text: str = Field(min_length=10)


class PrecedentCreateRequest(BaseModel):
    full_text: str = Field(min_length=15)
    court_type: str = ""
    chamber: str = ""
    esas_no: str = ""
    karar_no: str = ""
    karar_tarihi: str = ""
    law_branch: str = ""
    subject_summary: str = ""
    client_side: str = Field(default="lehe", pattern="^(lehe|aleyhe|notr)$")
    source_origin: str = "Yargıtay Karar Arama"
    source_url: str = ""
    tags: list[str] = Field(default_factory=list)


class PrecedentResearchRequest(BaseModel):
    case_summary: str = Field(min_length=5, max_length=10000)
    law_branch: str = ""
    client_role: str = "Davacı / Müvekkil"
    candidate_texts: str = ""  # Kullanıcının Yargıtay/UYAP'tan kopyaladığı aday kararlar (opsiyonel)
    selected_precedent_ids: list[str] = Field(default_factory=list)


def _precedent_dto(p: Precedent, snippet: str = "") -> dict:
    return {
        "id": p.id,
        "court_type": p.court_type,
        "chamber": p.chamber,
        "esas_no": p.esas_no,
        "karar_no": p.karar_no,
        "karar_tarihi": p.karar_tarihi,
        "law_branch": p.law_branch,
        "subject_summary": p.subject_summary,
        "snippet": snippet or p.subject_summary or p.full_text[:240],
        "full_text": p.full_text,
        "client_side": p.client_side,
        "source_origin": p.source_origin,
        "source_url": p.source_url,
        "is_verified": p.is_verified,
        "tags": json.loads(p.tags_json or "[]"),
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


@router.get("")
def list_precedents(
    q: str = Query(default=""),
    court_type: str = Query(default=""),
    law_branch: str = Query(default=""),
    client_side: str = Query(default=""),
    limit: int = Query(default=100, ge=1, le=300),
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(Precedent)
    if court_type:
        stmt = stmt.where(Precedent.court_type == court_type)
    if law_branch:
        stmt = stmt.where(Precedent.law_branch == law_branch)
    if client_side:
        stmt = stmt.where(Precedent.client_side == client_side)
    if q.strip():
        nq = f"%{turkish_normalize(q.strip())}%"
        stmt = stmt.where(
            or_(
                Precedent.normalized_text.like(nq),
                Precedent.esas_no.ilike(f"%{q.strip()}%"),
                Precedent.karar_no.ilike(f"%{q.strip()}%"),
                Precedent.chamber.ilike(f"%{q.strip()}%"),
            )
        )

    items = list(db.execute(stmt.order_by(Precedent.created_at.desc()).limit(limit)).scalars().all())
    return {
        "total": len(items),
        "precedents": [_precedent_dto(p, extract_snippet(p.full_text, q)) for p in items],
    }


@router.post("/parse-preview")
def parse_preview(payload: ParsePreviewRequest, _user: User = Depends(get_current_user)):
    return {"extracted": extract_precedent_metadata(payload.full_text)}


@router.post("")
def create_precedent(
    payload: PrecedentCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    auto = extract_precedent_metadata(payload.full_text)
    p = Precedent(
        court_type=payload.court_type.strip() or auto["court_type"],
        chamber=payload.chamber.strip() or auto["chamber"],
        esas_no=payload.esas_no.strip() or auto["esas_no"],
        karar_no=payload.karar_no.strip() or auto["karar_no"],
        karar_tarihi=payload.karar_tarihi.strip() or auto["karar_tarihi"],
        law_branch=payload.law_branch.strip() or auto["law_branch"],
        subject_summary=payload.subject_summary.strip() or auto["subject_summary"],
        full_text=payload.full_text.strip(),
        normalized_text=turkish_normalize(
            f"{payload.chamber or auto['chamber']} {payload.esas_no or auto['esas_no']} "
            f"{payload.karar_no or auto['karar_no']} {payload.subject_summary} {payload.full_text}"
        ),
        client_side=payload.client_side,
        source_origin=payload.source_origin.strip() or "Yargıtay Karar Arama",
        source_url=payload.source_url.strip(),
        is_verified=True,
        tags_json=json.dumps([t.strip() for t in payload.tags if t.strip()], ensure_ascii=False),
        created_by=current_user.id,
    )
    db.add(p)
    db.commit()
    db.refresh(p)

    log_audit(
        db,
        action="PRECEDENT_CREATE",
        user=current_user,
        target_type="precedent",
        target_id=p.id,
        request=request,
        details={"court": p.court_type, "esas": p.esas_no, "karar": p.karar_no},
    )
    return {"precedent": _precedent_dto(p)}


@router.post("/upload")
async def upload_precedent_file(
    request: Request,
    file: UploadFile = File(...),
    client_side: str = Form(default="lehe"),
    source_origin: str = Form(default="Yargıtay / UYAP Dosya"),
    tags: str = Form(default=""),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    raw = await file.read()
    parsed = parse_document_bytes(file.filename or "karar.txt", raw)
    if len(parsed.full_text.strip()) < 15:
        raise HTTPException(status_code=400, detail="Dosyadan yeterli karar metni çıkarılamadı.")

    auto = extract_precedent_metadata(parsed.full_text)
    tag_list = [t.strip() for t in tags.split(",") if t.strip()]
    p = Precedent(
        court_type=auto["court_type"],
        chamber=auto["chamber"],
        esas_no=auto["esas_no"],
        karar_no=auto["karar_no"],
        karar_tarihi=auto["karar_tarihi"],
        law_branch=auto["law_branch"],
        subject_summary=auto["subject_summary"],
        full_text=parsed.full_text.strip(),
        normalized_text=turkish_normalize(f"{auto['chamber']} {auto['esas_no']} {auto['karar_no']} {parsed.full_text}"),
        client_side=client_side if client_side in {"lehe", "aleyhe", "notr"} else "lehe",
        source_origin=source_origin,
        is_verified=True,
        tags_json=json.dumps(tag_list, ensure_ascii=False),
        created_by=current_user.id,
    )
    db.add(p)
    db.commit()
    db.refresh(p)

    log_audit(
        db,
        action="PRECEDENT_UPLOAD",
        user=current_user,
        target_type="precedent",
        target_id=p.id,
        request=request,
        details={"filename": file.filename, "esas": p.esas_no, "karar": p.karar_no},
    )
    return {"precedent": _precedent_dto(p)}


@router.delete("/{precedent_id}")
def delete_precedent(
    precedent_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    p = db.get(Precedent, precedent_id)
    if not p:
        raise HTTPException(status_code=404, detail="Emsal karar bulunamadı.")
    if current_user.role == "intern" and p.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Bu kararı silme yetkiniz yok.")
    db.delete(p)
    db.commit()
    log_audit(db, action="PRECEDENT_DELETE", user=current_user, target_type="precedent", target_id=precedent_id, request=request)
    return {"ok": True}


@router.post("/research")
def research_precedents(
    payload: PrecedentResearchRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    1) Ofis doğrulanmış emsal havuzunda olay özetine en yakın kararları skorlar,
    2) Yargıtay Karar Arama, UYAP Emsal, Danıştay ve AYM için optimize sorgular üretir,
    3) Müvekkil lehine uygunluk puanı & alıntı bloğu çıkaran Pro Köprü analiz paketini derler.
    """
    portal_queries = generate_portal_queries(payload.case_summary, payload.law_branch, payload.client_role)

    # Ofis havuzundaki kararları anahtar kelime örtüşmesine göre puanla
    terms = [t for t in re.findall(r"[a-z0-9]+", turkish_normalize(payload.case_summary)) if len(t) >= 3]
    all_precs = list(db.execute(select(Precedent)).scalars().all())

    scored: list[tuple[float, Precedent]] = []
    sel_set = set(payload.selected_precedent_ids)
    for p in all_precs:
        sc = 0.0
        if p.id in sel_set:
            sc += 10.0
        if payload.law_branch and turkish_normalize(payload.law_branch) in turkish_normalize(p.law_branch):
            sc += 2.0
        for t in set(terms):
            if t in p.normalized_text:
                sc += 1.5
        if sc > 0:
            scored.append((sc, p))

    scored.sort(key=lambda x: x[0], reverse=True)
    matched = scored[:6]

    # Pro Köprü Müvekkil Lehine İçtihat Uygunluk Analizi Paketi
    prompt_parts = [
        "=== ATAHUKUK — İÇTİHAT UYGUNLUK & MÜVEKKİL LEHİNE ANALİZ PAKETİ ===",
        "GÖREV: Aşağıdaki olay özeti ve müvekkil sıfatı açısından verilen GERÇEK mahkeme kararlarını incele.",
        "KURALLAR:",
        "1. ASLA aşağıda verilmeyen uydurma bir Esas veya Karar numarası üretme.",
        "2. Her bir karar için 0-100 arası 'Müvekkil Lehine Uygunluk Puanı' ver ve [LEHE] / [ALEYHE] / [KISMİ] olarak sınıflandır.",
        "3. Müvekkilimiz açısından örtüşen kararların gerçek Mahkeme, Daire, Esas No, Karar No ve Tarih bilgisiyle dilekçeye doğrudan yapıştırılabilecek alıntı paragrafını çıkar.",
        "4. Aleyhe olan kararlar varsa karşı taraf ileri sürerse nasıl ayırt edebileceğimizi (distinguish) kısaca belirt.",
        f"\n--- OLAY ÖZETİ & MÜVEKKİL KONUMU ---\nHukuk Dalı: {payload.law_branch or 'Genel'}\nMüvekkil Sıfatı: {payload.client_role}\nOlay:\n{payload.case_summary.strip()}",
    ]

    if matched:
        prompt_parts.append("\n--- OFİS DOĞRULANMIŞ EMSAL HAVUZUNDAN EŞLEŞEN KARARLAR ---")
        for idx, (_sc, p) in enumerate(matched, start=1):
            hdr = f"[EMSAL-{idx}] {p.court_type} {p.chamber} | E. {p.esas_no or '-'}, K. {p.karar_no or '-'}, T. {p.karar_tarihi or '-'}"
            prompt_parts.append(f"\n{hdr}\n{p.full_text[:3000]}")

    if payload.candidate_texts.strip():
        prompt_parts.append(
            "\n--- YARGITAY / UYAP PORTALINDAN AKTARILAN ADAY KARAR METİNLERİ ---\n"
            + payload.candidate_texts.strip()[:15000]
        )

    if not matched and not payload.candidate_texts.strip():
        prompt_parts.append(
            "\n(Not: Henüz aday karar metni yapıştırılmadı. Yukarıdaki olay için Yargıtay Karar Arama ve UYAP Emsal'de "
            "en yüksek isabeti verecek alternatif anahtar kelime kombinasyonlarını, ilgili Yargıtay Dairesini ve "
            "arayacağımız hukuki ilkeleri listele; ancak kesinlikle uydurma Esas/Karar numarası yazma.)"
        )

    analysis_prompt = "\n".join(prompt_parts)
    log_audit(
        db,
        action="PRECEDENT_RESEARCH",
        user=current_user,
        target_type="precedent",
        request=request,
        details={"matched_pool": len(matched), "has_candidates": bool(payload.candidate_texts.strip())},
    )

    return {
        "portal_queries": portal_queries,
        "matched_precedents": [
            {**_precedent_dto(p, extract_snippet(p.full_text, payload.case_summary)), "match_score": round(sc, 1)}
            for sc, p in matched
        ],
        "analysis_prompt": analysis_prompt,
    }
