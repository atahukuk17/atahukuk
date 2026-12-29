import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import log_audit
from app.deps import get_current_user, get_db
from app.models import Draft, DraftVersion, LegalClause, User
from app.routers.documents import _safe_filename, _store_parsed_document
from app.services.doc_parser import ParsedDocument
from app.services.udf_service import build_udf

router = APIRouter(prefix="/api", tags=["drafts_and_clauses"])


class DraftCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    content: str = ""
    law_branch: str = "Genel"
    doc_subtype: str = "Dilekçe"
    court_name: str = ""
    case_number: str = ""
    citations: list[dict] = Field(default_factory=list)
    note: str = "İlk taslak"


class DraftUpdateRequest(BaseModel):
    title: str | None = None
    content: str | None = None
    law_branch: str | None = None
    doc_subtype: str | None = None
    court_name: str | None = None
    case_number: str | None = None
    citations: list[dict] | None = None
    note: str = "Düzenleme"


class DraftStatusRequest(BaseModel):
    status: str = Field(pattern="^(draft|review|approved)$")
    review_note: str = ""


class ClauseCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    category: str = Field(default="Ofis Blokları", max_length=80)
    law_branch: str = Field(default="Genel", max_length=80)
    content: str = Field(min_length=5)


def _draft_dto(d: Draft, user_map: dict[str, str], include_versions: bool = False) -> dict:
    data = {
        "id": d.id,
        "title": d.title,
        "content": d.content,
        "law_branch": d.law_branch,
        "doc_subtype": d.doc_subtype,
        "court_name": d.court_name,
        "case_number": d.case_number,
        "status": d.status,
        "version": d.version,
        "review_note": d.review_note,
        "citations": json.loads(d.citations_json or "[]"),
        "created_by": d.created_by,
        "author_name": user_map.get(d.created_by, ""),
        "reviewed_by": d.reviewed_by,
        "reviewer_name": user_map.get(d.reviewed_by, "") if d.reviewed_by else "",
        "created_at": d.created_at.isoformat() if d.created_at else None,
        "updated_at": d.updated_at.isoformat() if d.updated_at else None,
    }
    if include_versions:
        data["versions"] = [
            {
                "id": v.id,
                "version_number": v.version_number,
                "title": v.title,
                "content": v.content,
                "note": v.note,
                "saved_by_name": user_map.get(v.saved_by, ""),
                "created_at": v.created_at.isoformat() if v.created_at else None,
            }
            for v in d.versions
        ]
    return data


@router.get("/drafts")
def list_drafts(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    drafts = list(db.execute(select(Draft).order_by(Draft.updated_at.desc())).scalars().all())
    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}
    return {"drafts": [_draft_dto(d, user_map) for d in drafts]}


@router.post("/drafts")
def create_draft(
    payload: DraftCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    draft = Draft(
        title=payload.title.strip(),
        content=payload.content,
        law_branch=payload.law_branch.strip() or "Genel",
        doc_subtype=payload.doc_subtype.strip() or "Dilekçe",
        court_name=payload.court_name.strip(),
        case_number=payload.case_number.strip(),
        status="draft",
        version=1,
        citations_json=json.dumps(payload.citations, ensure_ascii=False),
        created_by=current_user.id,
    )
    db.add(draft)
    db.flush()
    db.add(
        DraftVersion(
            draft_id=draft.id,
            version_number=1,
            title=draft.title,
            content=draft.content,
            note=payload.note[:240],
            saved_by=current_user.id,
        )
    )
    db.commit()
    db.refresh(draft)

    log_audit(db, action="DRAFT_CREATE", user=current_user, target_type="draft", target_id=draft.id, request=request)
    return {"draft": _draft_dto(draft, {current_user.id: current_user.full_name}, include_versions=True)}


@router.get("/drafts/{draft_id}")
def get_draft(draft_id: str, _user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    draft = db.get(Draft, draft_id)
    if not draft:
        raise HTTPException(status_code=404, detail="Taslak bulunamadı.")
    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}
    return {"draft": _draft_dto(draft, user_map, include_versions=True)}


@router.put("/drafts/{draft_id}")
def update_draft(
    draft_id: str,
    payload: DraftUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    draft = db.get(Draft, draft_id)
    if not draft:
        raise HTTPException(status_code=404, detail="Taslak bulunamadı.")

    if payload.title is not None:
        draft.title = payload.title.strip() or draft.title
    if payload.content is not None:
        draft.content = payload.content
    if payload.law_branch is not None:
        draft.law_branch = payload.law_branch.strip() or "Genel"
    if payload.doc_subtype is not None:
        draft.doc_subtype = payload.doc_subtype.strip() or "Dilekçe"
    if payload.court_name is not None:
        draft.court_name = payload.court_name.strip()
    if payload.case_number is not None:
        draft.case_number = payload.case_number.strip()
    if payload.citations is not None:
        draft.citations_json = json.dumps(payload.citations, ensure_ascii=False)

    draft.version += 1
    draft.updated_at = datetime.now(timezone.utc)
    db.add(
        DraftVersion(
            draft_id=draft.id,
            version_number=draft.version,
            title=draft.title,
            content=draft.content,
            note=(payload.note or f"Sürüm {draft.version}")[:240],
            saved_by=current_user.id,
        )
    )
    db.commit()
    db.refresh(draft)

    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}
    log_audit(db, action="DRAFT_UPDATE", user=current_user, target_type="draft", target_id=draft.id, request=request)
    return {"draft": _draft_dto(draft, user_map, include_versions=True)}


@router.post("/drafts/{draft_id}/status")
def update_draft_status(
    draft_id: str,
    payload: DraftStatusRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    draft = db.get(Draft, draft_id)
    if not draft:
        raise HTTPException(status_code=404, detail="Taslak bulunamadı.")

    if payload.status == "approved" and current_user.role == "intern":
        raise HTTPException(status_code=403, detail="Stajyer rolü taslağı nihai onaylayamaz; lütfen 'Onaya Gönder' seçeneğini kullanın.")

    draft.status = payload.status
    if payload.review_note is not None:
        draft.review_note = payload.review_note.strip()
    if payload.status in {"approved", "draft"} and current_user.role in {"admin", "lawyer"}:
        draft.reviewed_by = current_user.id
    draft.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(draft)

    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}
    log_audit(
        db,
        action="DRAFT_STATUS",
        user=current_user,
        target_type="draft",
        target_id=draft.id,
        request=request,
        details={"status": draft.status},
    )
    return {"draft": _draft_dto(draft, user_map, include_versions=True)}


@router.post("/drafts/{draft_id}/archive")
def archive_draft_to_vault(
    draft_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    draft = db.get(Draft, draft_id)
    if not draft:
        raise HTTPException(status_code=404, detail="Taslak bulunamadı.")
    if not draft.content.strip():
        raise HTTPException(status_code=400, detail="Boş taslak arşive aktarılamaz.")

    udf_bytes = build_udf(draft.title, draft.content)
    parsed = ParsedDocument(
        full_text=draft.content.strip(),
        page_count=max(1, (len(draft.content) + 2499) // 2500),
        ocr_used=False,
        pages=[(1, draft.content.strip())],
    )
    fname = _safe_filename(draft.title, ".udf")
    doc, is_duplicate = _store_parsed_document(
        db=db,
        user=current_user,
        raw_bytes=udf_bytes,
        original_filename=fname,
        mime_type="application/zip",
        parsed=parsed,
        library_type="petition",
        title=draft.title,
        law_branch=draft.law_branch,
        doc_subtype=draft.doc_subtype,
        court_name=draft.court_name,
        case_number=draft.case_number,
        source_author="",
        source_category="",
        is_confidential=False,
        tags=[draft.law_branch, "ai-atolye"],
    )
    log_audit(
        db,
        action="DRAFT_ARCHIVED",
        user=current_user,
        target_type="petition",
        target_id=doc.id,
        request=request,
        details={"draft_id": draft.id},
    )
    return {"ok": True, "document_id": doc.id, "is_duplicate": is_duplicate}


@router.delete("/drafts/{draft_id}")
def delete_draft(
    draft_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    draft = db.get(Draft, draft_id)
    if not draft:
        raise HTTPException(status_code=404, detail="Taslak bulunamadı.")
    if current_user.role != "admin" and draft.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Yalnızca kendi taslağınızı veya yöneticiyseniz tüm taslakları silebilirsiniz.")
    db.delete(draft)
    db.commit()
    log_audit(db, action="DRAFT_DELETE", user=current_user, target_type="draft", target_id=draft_id, request=request)
    return {"ok": True}


# --- Hazır Hukuki Bloklar (Clause Library) ---
@router.get("/clauses")
def list_clauses(_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    items = list(db.execute(select(LegalClause).order_by(LegalClause.category.asc(), LegalClause.title.asc())).scalars().all())
    return {
        "clauses": [
            {
                "id": c.id,
                "title": c.title,
                "category": c.category,
                "law_branch": c.law_branch,
                "content": c.content,
                "is_system": c.is_system,
            }
            for c in items
        ]
    }


@router.post("/clauses")
def create_clause(
    payload: ClauseCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    c = LegalClause(
        title=payload.title.strip(),
        category=payload.category.strip() or "Ofis Blokları",
        law_branch=payload.law_branch.strip() or "Genel",
        content=payload.content.strip(),
        is_system=False,
        created_by=current_user.id,
    )
    db.add(c)
    db.commit()
    db.refresh(c)
    return {
        "clause": {
            "id": c.id,
            "title": c.title,
            "category": c.category,
            "law_branch": c.law_branch,
            "content": c.content,
            "is_system": c.is_system,
        }
    }


@router.delete("/clauses/{clause_id}")
def delete_clause(
    clause_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    c = db.get(LegalClause, clause_id)
    if not c:
        raise HTTPException(status_code=404, detail="Hukuki blok bulunamadı.")
    if c.is_system and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Sistem bloklarını yalnızca yönetici silebilir.")
    if not c.is_system and current_user.role != "admin" and c.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Bu bloğu silme yetkiniz yok.")
    db.delete(c)
    db.commit()
    return {"ok": True}
