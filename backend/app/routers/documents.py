import asyncio
import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, defer

from app.audit import log_audit
from app.config import MAX_UPLOAD_MB, VAULT_DIR
from app.deps import get_current_user, get_db
from app.models import Document, DocumentChunk, DocumentPermission, User
from app.security import decrypt_vault_bytes, encrypt_vault_bytes, sha256_hex
from app.services.doc_parser import (
    SUPPORTED_EXTENSIONS,
    ParsedDocument,
    build_docx,
    chunk_document,
    parse_document_bytes,
)
from app.services.search_service import (
    can_user_access_document,
    index_document_fts,
    remove_document_fts,
    search_documents,
)
from app.services.text_utils import auto_extract_metadata, turkish_normalize
from app.services.udf_service import build_udf

router = APIRouter(prefix="/api/documents", tags=["documents"])


class UpdateDocumentRequest(BaseModel):
    title: str | None = None
    full_text: str | None = None
    law_branch: str | None = None
    doc_subtype: str | None = None
    court_name: str | None = None
    case_number: str | None = None
    source_author: str | None = None
    source_category: str | None = None
    is_confidential: bool | None = None
    summary: str | None = None
    tags: list[str] | None = None
    allowed_user_ids: list[str] | None = None


class CreateTextDocumentRequest(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    content: str = Field(min_length=1)
    library_type: str = "petition"
    law_branch: str = ""
    doc_subtype: str = ""
    court_name: str = ""
    case_number: str = ""
    source_author: str = ""
    source_category: str = ""
    is_confidential: bool = False
    tags: list[str] = Field(default_factory=list)


class ExportRequest(BaseModel):
    title: str = "AtaHukuk_Dilekce"
    content: str


class BulkDeleteRequest(BaseModel):
    doc_ids: list[str] = Field(min_length=1, max_length=200)


class CheckExistingRequest(BaseModel):
    filenames: list[str] = Field(default_factory=list, max_length=5000)
    library_type: str = "petition"


def _safe_filename(name: str, ext: str) -> str:
    clean = re.sub(r'[\\/:*?"<>|]+', "_", (name or "belge").strip())
    clean = re.sub(r"\s+", "_", clean)[:90] or "belge"
    if not clean.lower().endswith(ext.lower()):
        clean += ext
    return clean


def _content_disposition(filename: str) -> str:
    ascii_fallback = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
    return f"attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{quote(filename)}"


def _doc_summary_dto(doc: Document, snippet: str = "", uploader_name: str = "") -> dict:
    return {
        "id": doc.id,
        "library_type": doc.library_type,
        "title": doc.title,
        "original_filename": doc.original_filename,
        "file_ext": doc.file_ext,
        "file_size": doc.file_size,
        "law_branch": doc.law_branch,
        "doc_subtype": doc.doc_subtype,
        "court_name": doc.court_name,
        "case_number": doc.case_number,
        "source_author": doc.source_author,
        "source_category": doc.source_category,
        "page_count": doc.page_count,
        "ocr_used": doc.ocr_used,
        "is_confidential": doc.is_confidential,
        "summary": doc.summary,
        "snippet": snippet or doc.summary,
        "tags": json.loads(doc.tags_json or "[]"),
        "created_by": doc.created_by,
        "uploader_name": uploader_name,
        "created_at": doc.created_at.isoformat() if doc.created_at else None,
        "updated_at": doc.updated_at.isoformat() if doc.updated_at else None,
    }


def _store_parsed_document(
    db: Session,
    user: User,
    raw_bytes: bytes,
    original_filename: str,
    mime_type: str,
    parsed: ParsedDocument,
    library_type: str,
    title: str,
    law_branch: str,
    doc_subtype: str,
    court_name: str,
    case_number: str,
    source_author: str,
    source_category: str,
    is_confidential: bool,
    tags: list[str],
) -> tuple[Document, bool]:
    file_hash = sha256_hex(raw_bytes)
    fname_lower = (original_filename or "").strip().lower()
    existing = db.execute(
        select(Document).where(
            Document.library_type == library_type,
            or_(
                Document.sha256_hash == file_hash,
                func.lower(Document.original_filename) == fname_lower,
            ),
        )
    ).scalars().first()
    if existing:
        return existing, True

    ext = Path(original_filename).suffix.lower() or ".udf"
    clean_title = (title or "").strip() or Path(original_filename).stem
    auto_meta = auto_extract_metadata(clean_title, parsed.full_text)

    vault_name = f"{uuid.uuid4()}.enc"
    encrypted_blob, wrapped_dek = encrypt_vault_bytes(raw_bytes)
    (VAULT_DIR / vault_name).write_bytes(encrypted_blob)
    # Bulutta (Render geçici diski) veri kaybını önlemek için <=25 MB şifreli dosyayı DB'de de yedekle
    db_blob = encrypted_blob if len(encrypted_blob) <= 25 * 1024 * 1024 else None

    doc = Document(
        library_type=library_type if library_type in {"petition", "source"} else "petition",
        title=clean_title[:300],
        original_filename=original_filename[:300],
        mime_type=mime_type or "application/octet-stream",
        file_ext=ext,
        file_size=len(raw_bytes),
        encrypted_path=vault_name,
        encrypted_dek=wrapped_dek,
        encrypted_blob=db_blob,
        sha256_hash=file_hash,
        full_text=parsed.full_text,
        normalized_title=turkish_normalize(clean_title),
        normalized_content=turkish_normalize(parsed.full_text),
        law_branch=(law_branch or "").strip() or auto_meta["law_branch"],
        doc_subtype=(doc_subtype or "").strip() or (
            source_category.capitalize() if library_type == "source" and source_category else auto_meta["doc_subtype"]
        ),
        court_name=(court_name or "").strip() or auto_meta["court_name"],
        case_number=(case_number or "").strip() or auto_meta["case_number"],
        source_author=(source_author or "").strip(),
        source_category=(source_category or "").strip().lower(),
        page_count=parsed.page_count,
        ocr_used=parsed.ocr_used,
        is_confidential=is_confidential,
        summary=auto_meta["summary"],
        tags_json=json.dumps([t.strip() for t in tags if t.strip()], ensure_ascii=False),
        created_by=user.id,
    )
    db.add(doc)
    db.flush()

    chunks = chunk_document(parsed, library_type=doc.library_type, source_category=doc.source_category)
    for ch in chunks:
        db.add(
            DocumentChunk(
                document_id=doc.id,
                chunk_index=ch.chunk_index,
                page_number=ch.page_number,
                article_ref=ch.article_ref,
                heading=ch.heading,
                content=ch.content,
                normalized_content=turkish_normalize(ch.content),
            )
        )

    index_document_fts(db, doc)
    db.commit()
    db.refresh(doc)
    return doc, False


@router.get("/stats")
def get_stats(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    base_stmt = select(Document).options(
        defer(Document.encrypted_blob),
        defer(Document.full_text),
        defer(Document.normalized_content),
    )
    if current_user.role != "admin":
        allowed_ids = select(DocumentPermission.document_id).where(DocumentPermission.user_id == current_user.id)
        base_stmt = base_stmt.where(
            or_(
                Document.is_confidential.is_(False),
                Document.created_by == current_user.id,
                Document.id.in_(allowed_ids),
            )
        )

    docs = list(db.execute(base_stmt.order_by(Document.created_at.desc())).scalars().all())
    petitions = [d for d in docs if d.library_type == "petition"]
    sources = [d for d in docs if d.library_type == "source"]

    branch_counts: dict[str, int] = {}
    for d in petitions:
        branch_counts[d.law_branch] = branch_counts.get(d.law_branch, 0) + 1

    source_cats = {"mevzuat": 0, "doktrin": 0, "makale": 0, "ictihat": 0}
    for s in sources:
        cat = s.source_category if s.source_category in source_cats else "doktrin"
        source_cats[cat] += 1

    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}

    return {
        "total_documents": len(docs),
        "total_petitions": len(petitions),
        "total_sources": len(sources),
        "total_udf": sum(1 for d in docs if d.file_ext == ".udf"),
        "total_ocr": sum(1 for d in docs if d.ocr_used),
        "total_tif": sum(1 for d in docs if d.file_ext in {".tif", ".tiff"}),
        "branch_counts": branch_counts,
        "source_categories": source_cats,
        "recent_documents": [_doc_summary_dto(d, uploader_name=user_map.get(d.created_by, "")) for d in docs[:8]],
    }


@router.get("")
def list_and_search_documents(
    q: str = Query(default=""),
    mode: str = Query(default="both", pattern="^(title|content|both)$"),
    library_type: str | None = Query(default=None),
    law_branch: str | None = Query(default=None),
    doc_subtype: str | None = Query(default=None),
    source_category: str | None = Query(default=None),
    file_ext: str | None = Query(default=None),
    year: int | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    results, total = search_documents(
        db=db,
        user=current_user,
        q=q,
        mode=mode,
        library_type=library_type or None,
        law_branch=law_branch or None,
        doc_subtype=doc_subtype or None,
        source_category=source_category or None,
        file_ext=file_ext or None,
        year=year,
        limit=limit,
        offset=offset,
    )

    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}
    items = [_doc_summary_dto(doc, snippet=snip, uploader_name=user_map.get(doc.created_by, "")) for doc, snip in results]

    # Filtre seçenekleri (facets)
    facet_stmt = select(Document.law_branch, Document.doc_subtype, Document.file_ext, Document.source_category)
    if library_type:
        facet_stmt = facet_stmt.where(Document.library_type == library_type)
    facet_rows = db.execute(facet_stmt).all()

    return {
        "items": items,
        "total": total,
        "facets": {
            "law_branches": sorted({r[0] for r in facet_rows if r[0]}),
            "doc_subtypes": sorted({r[1] for r in facet_rows if r[1]}),
            "file_exts": sorted({r[2] for r in facet_rows if r[2]}),
            "source_categories": sorted({r[3] for r in facet_rows if r[3]}),
        },
    }


@router.post("/check-existing")
def check_existing_filenames(
    payload: CheckExistingRequest,
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Seçilen dosya adlarından hangilerinin hedef kütüphanede zaten yüklü olduğunu hızla döner."""
    lib = payload.library_type if payload.library_type in {"petition", "source"} else "petition"
    rows = db.execute(
        select(Document.original_filename).where(Document.library_type == lib)
    ).scalars().all()
    existing_lower = {(r or "").strip().lower() for r in rows if r}
    matched = [fn for fn in payload.filenames if (fn or "").strip().lower() in existing_lower]
    return {"existing_filenames": matched, "existing_count": len(matched)}


@router.post("/cleanup-jpeg")
def cleanup_jpeg_documents(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Yalnızca yönetici JPEG temizliği yapabilir.")
    docs = list(
        db.execute(
            select(Document)
            .options(defer(Document.encrypted_blob), defer(Document.full_text), defer(Document.normalized_content))
            .where(func.lower(Document.file_ext).in_([".jpg", ".jpeg"]))
        ).scalars().all()
    )
    removed = 0
    for d in docs:
        vp = VAULT_DIR / d.encrypted_path
        remove_document_fts(db, d.id)
        db.delete(d)
        removed += 1
        if vp.exists():
            try:
                vp.unlink()
            except Exception:
                pass
    db.commit()
    if removed:
        log_audit(db, action="DOC_CLEANUP_JPEG", user=current_user, target_type="document", request=request, details={"removed": removed})
    return {"removed": removed}


@router.post("/upload")
async def upload_documents(
    request: Request,
    files: list[UploadFile] = File(...),
    library_type: str = Form(default="petition"),
    title: str = Form(default=""),
    law_branch: str = Form(default=""),
    doc_subtype: str = Form(default=""),
    court_name: str = Form(default=""),
    case_number: str = Form(default=""),
    source_author: str = Form(default=""),
    source_category: str = Form(default=""),
    is_confidential: bool = Form(default=False),
    tags: str = Form(default=""),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    tag_list = [t.strip() for t in tags.split(",") if t.strip()]
    lib_norm = library_type if library_type in {"petition", "source"} else "petition"
    uploaded_results = []
    errors = []

    for f in files:
        fname = f.filename or "belge.txt"
        ext = Path(fname).suffix.lower()
        if ext in {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".gif", ".heic", ".heif", ".svg", ".ico"}:
            errors.append({"filename": fname, "error": "Görsel dosyaları politika gereği yüklenmez (atlandı)."})
            continue
        if ext not in SUPPORTED_EXTENSIONS:
            errors.append({"filename": fname, "error": f"Desteklenmeyen dosya türü: {ext}"})
            continue

        # Birebir aynı dosya adı zaten yüklüyse OCR/parse yapmadan anında atla (mükerrer önleme)
        existing_by_name = db.execute(
            select(Document)
            .options(defer(Document.encrypted_blob), defer(Document.full_text), defer(Document.normalized_content))
            .where(
                Document.library_type == lib_norm,
                func.lower(Document.original_filename) == fname.strip().lower(),
            )
        ).scalars().first()
        if existing_by_name:
            dto = _doc_summary_dto(existing_by_name, uploader_name=current_user.full_name)
            dto["is_duplicate"] = True
            uploaded_results.append(dto)
            continue

        raw_bytes = await f.read()
        max_safe_mb = min(MAX_UPLOAD_MB, 10)
        if len(raw_bytes) > max_safe_mb * 1024 * 1024:
            errors.append({"filename": fname, "error": f"Dosya boyutu {max_safe_mb} MB sınırını aştığı için atlandı (donma önlendi)."})
            continue
        if len(raw_bytes) == 0:
            errors.append({"filename": fname, "error": "Boş dosya yüklenemez."})
            continue

        try:
            # Ayrıştırmayı ayrı iş parçacığında ve 25 sn zaman aşımıyla çalıştır (takılan dosya sunucuyu kilitlemesin)
            parsed = await asyncio.wait_for(
                run_in_threadpool(parse_document_bytes, fname, raw_bytes),
                timeout=25.0,
            )
            doc_title = title.strip() if (len(files) == 1 and title.strip()) else Path(fname).stem
            doc, is_duplicate = _store_parsed_document(
                db=db,
                user=current_user,
                raw_bytes=raw_bytes,
                original_filename=fname,
                mime_type=f.content_type or "application/octet-stream",
                parsed=parsed,
                library_type=library_type,
                title=doc_title,
                law_branch=law_branch,
                doc_subtype=doc_subtype,
                court_name=court_name,
                case_number=case_number,
                source_author=source_author,
                source_category=source_category,
                is_confidential=is_confidential,
                tags=tag_list,
            )
            if not is_duplicate:
                log_audit(
                    db,
                    action="DOC_UPLOAD",
                    user=current_user,
                    target_type=doc.library_type,
                    target_id=doc.id,
                    request=request,
                    details={"filename": fname, "ext": ext, "ocr_used": doc.ocr_used, "pages": doc.page_count},
                )
            dto = _doc_summary_dto(doc, uploader_name=current_user.full_name)
            dto["is_duplicate"] = is_duplicate
            uploaded_results.append(dto)
        except asyncio.TimeoutError:
            errors.append({"filename": fname, "error": "Dosya işleme süresi aşıldı (takılma önlendi — atlandı)."})
        except Exception as exc:
            errors.append({"filename": fname, "error": str(exc)})

    return {"uploaded": uploaded_results, "errors": errors}


@router.post("/create-text")
def create_text_document(
    payload: CreateTextDocumentRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    is_source = payload.library_type == "source"
    clean_text = payload.content.strip()
    if is_source:
        raw_bytes = clean_text.encode("utf-8")
        fname = _safe_filename(payload.title, ".txt")
        mime_type = "text/plain; charset=utf-8"
    else:
        raw_bytes = build_udf(payload.title, clean_text)
        fname = _safe_filename(payload.title, ".udf")
        mime_type = "application/zip"

    parsed = ParsedDocument(
        full_text=clean_text,
        page_count=max(1, (len(clean_text) + 2499) // 2500),
        ocr_used=False,
        pages=[(1, clean_text)],
    )
    doc, is_duplicate = _store_parsed_document(
        db=db,
        user=current_user,
        raw_bytes=raw_bytes,
        original_filename=fname,
        mime_type=mime_type,
        parsed=parsed,
        library_type=payload.library_type,
        title=payload.title,
        law_branch=payload.law_branch,
        doc_subtype=payload.doc_subtype,
        court_name=payload.court_name,
        case_number=payload.case_number,
        source_author=payload.source_author,
        source_category=payload.source_category,
        is_confidential=payload.is_confidential,
        tags=payload.tags,
    )
    log_audit(
        db,
        action="DOC_CREATE_TEXT",
        user=current_user,
        target_type=doc.library_type,
        target_id=doc.id,
        request=request,
        details={"title": doc.title, "source_category": doc.source_category},
    )
    return {"document": _doc_summary_dto(doc, uploader_name=current_user.full_name), "is_duplicate": is_duplicate}


@router.post("/export-udf")
def export_adhoc_udf(
    payload: ExportRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    udf_bytes = build_udf(payload.title, payload.content)
    filename = _safe_filename(payload.title, ".udf")
    log_audit(db, action="UDF_EXPORT", user=current_user, target_type="adhoc", request=request, details={"title": payload.title})
    return Response(
        content=udf_bytes,
        media_type="application/octet-stream",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


@router.post("/export-docx")
def export_adhoc_docx(
    payload: ExportRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    docx_bytes = build_docx(payload.title, payload.content)
    filename = _safe_filename(payload.title, ".docx")
    log_audit(db, action="DOCX_EXPORT", user=current_user, target_type="adhoc", request=request, details={"title": payload.title})
    return Response(
        content=docx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


@router.post("/bulk-delete")
def bulk_delete_documents(
    payload: BulkDeleteRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "intern":
        raise HTTPException(status_code=403, detail="Stajyer rolünün kalıcı silme yetkisi yoktur.")

    unique_ids = list(dict.fromkeys([d.strip() for d in payload.doc_ids if d and d.strip()]))
    deleted_ids: list[str] = []
    skipped: list[dict[str, str]] = []
    vault_paths: list[str] = []

    for doc_id in unique_ids:
        doc = db.get(Document, doc_id)
        if not doc:
            skipped.append({"id": doc_id, "reason": "Belge bulunamadı."})
            continue
        if current_user.role == "lawyer" and doc.created_by != current_user.id:
            skipped.append({"id": doc_id, "reason": f"'{doc.title}' başka bir kullanıcıya ait."})
            continue

        vault_paths.append(doc.encrypted_path)
        remove_document_fts(db, doc.id)
        db.delete(doc)
        deleted_ids.append(doc_id)

    db.commit()

    for vp in vault_paths:
        vf = VAULT_DIR / vp
        if vf.exists():
            try:
                vf.unlink()
            except Exception:
                pass

    if deleted_ids:
        log_audit(
            db,
            action="DOC_BULK_DELETE",
            user=current_user,
            target_type="document",
            request=request,
            details={"deleted_count": len(deleted_ids), "skipped_count": len(skipped)},
        )

    return {"deleted_ids": deleted_ids, "deleted_count": len(deleted_ids), "skipped": skipped}


@router.get("/{doc_id}")
def get_document_detail(
    doc_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Belge bulunamadı.")
    if not can_user_access_document(db, current_user, doc):
        raise HTTPException(status_code=403, detail="Bu gizli belgeyi görüntüleme yetkiniz yok.")

    uploader = db.get(User, doc.created_by)
    log_audit(db, action="DOC_VIEW", user=current_user, target_type=doc.library_type, target_id=doc.id, request=request)

    dto = _doc_summary_dto(doc, uploader_name=uploader.full_name if uploader else "")
    dto["full_text"] = doc.full_text
    dto["chunks"] = [
        {
            "id": ch.id,
            "chunk_index": ch.chunk_index,
            "page_number": ch.page_number,
            "article_ref": ch.article_ref,
            "heading": ch.heading,
            "content": ch.content,
        }
        for ch in doc.chunks
    ]
    dto["allowed_user_ids"] = [p.user_id for p in doc.permissions]
    return {"document": dto}


@router.put("/{doc_id}")
def update_document(
    doc_id: str,
    payload: UpdateDocumentRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Belge bulunamadı.")
    if not can_user_access_document(db, current_user, doc):
        raise HTTPException(status_code=403, detail="Bu belgeyi düzenleme yetkiniz yok.")
    if current_user.role == "intern" and doc.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Stajyer rolü yalnızca kendi eklediği taslakları düzenleyebilir.")

    if payload.title is not None:
        doc.title = payload.title.strip()[:300] or doc.title
        doc.normalized_title = turkish_normalize(doc.title)
    if payload.law_branch is not None:
        doc.law_branch = payload.law_branch.strip() or "Genel"
    if payload.doc_subtype is not None:
        doc.doc_subtype = payload.doc_subtype.strip() or "Dilekçe"
    if payload.court_name is not None:
        doc.court_name = payload.court_name.strip()
    if payload.case_number is not None:
        doc.case_number = payload.case_number.strip()
    if payload.source_author is not None:
        doc.source_author = payload.source_author.strip()
    if payload.source_category is not None:
        doc.source_category = payload.source_category.strip().lower()
    if payload.summary is not None:
        doc.summary = payload.summary.strip()
    if payload.tags is not None:
        doc.tags_json = json.dumps([t.strip() for t in payload.tags if t.strip()], ensure_ascii=False)
    if payload.is_confidential is not None and (current_user.role == "admin" or doc.created_by == current_user.id):
        doc.is_confidential = payload.is_confidential

    if payload.full_text is not None:
        doc.full_text = payload.full_text
        doc.normalized_content = turkish_normalize(payload.full_text)
        # Parçaları yeniden oluştur
        for old_ch in list(doc.chunks):
            db.delete(old_ch)
        db.flush()
        parsed = ParsedDocument(
            full_text=payload.full_text,
            page_count=max(1, (len(payload.full_text) + 2499) // 2500),
            ocr_used=doc.ocr_used,
            pages=[(1, payload.full_text)],
        )
        for ch in chunk_document(parsed, library_type=doc.library_type, source_category=doc.source_category):
            db.add(
                DocumentChunk(
                    document_id=doc.id,
                    chunk_index=ch.chunk_index,
                    page_number=ch.page_number,
                    article_ref=ch.article_ref,
                    heading=ch.heading,
                    content=ch.content,
                    normalized_content=turkish_normalize(ch.content),
                )
            )

    if payload.allowed_user_ids is not None and current_user.role == "admin":
        for p in list(doc.permissions):
            db.delete(p)
        db.flush()
        for uid in set(payload.allowed_user_ids):
            db.add(DocumentPermission(document_id=doc.id, user_id=uid, access_level="read", granted_by=current_user.id))

    doc.updated_at = datetime.now(timezone.utc)
    index_document_fts(db, doc)
    db.commit()
    db.refresh(doc)

    log_audit(db, action="DOC_UPDATE", user=current_user, target_type=doc.library_type, target_id=doc.id, request=request)
    return {"document": _doc_summary_dto(doc)}


@router.delete("/{doc_id}")
def delete_document(
    doc_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Belge bulunamadı.")

    if current_user.role == "intern":
        raise HTTPException(status_code=403, detail="Stajyer rolünün kalıcı silme yetkisi yoktur.")
    if current_user.role == "lawyer" and doc.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Avukat rolü yalnızca kendi yüklediği belgeleri silebilir.")

    vault_file = VAULT_DIR / doc.encrypted_path
    title_snap = doc.title
    lib_snap = doc.library_type

    remove_document_fts(db, doc.id)
    db.delete(doc)
    db.commit()

    if vault_file.exists():
        try:
            vault_file.unlink()
        except Exception:
            pass

    log_audit(
        db,
        action="DOC_DELETE",
        user=current_user,
        target_type=lib_snap,
        target_id=doc_id,
        request=request,
        details={"title": title_snap},
    )
    return {"ok": True}


@router.get("/{doc_id}/download")
def download_original(
    doc_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Belge bulunamadı.")
    if not can_user_access_document(db, current_user, doc):
        raise HTTPException(status_code=403, detail="Bu gizli belgeyi indirme yetkiniz yok.")

    vault_file = VAULT_DIR / doc.encrypted_path
    if vault_file.exists():
        encrypted_bytes = vault_file.read_bytes()
    elif doc.encrypted_blob:
        encrypted_bytes = doc.encrypted_blob
    else:
        raise HTTPException(status_code=404, detail="Şifreli dosya kasasında belge bulunamadı.")

    raw_bytes = decrypt_vault_bytes(encrypted_bytes, doc.encrypted_dek)
    log_audit(db, action="DOC_DOWNLOAD", user=current_user, target_type=doc.library_type, target_id=doc.id, request=request)
    return Response(
        content=raw_bytes,
        media_type=doc.mime_type or "application/octet-stream",
        headers={"Content-Disposition": _content_disposition(doc.original_filename)},
    )


@router.get("/{doc_id}/export-udf")
def export_document_udf(
    doc_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Belge bulunamadı.")
    if not can_user_access_document(db, current_user, doc):
        raise HTTPException(status_code=403, detail="Bu gizli belgeyi dışa aktarma yetkiniz yok.")

    udf_bytes = build_udf(doc.title, doc.full_text)
    filename = _safe_filename(doc.title, ".udf")
    log_audit(db, action="UDF_EXPORT", user=current_user, target_type=doc.library_type, target_id=doc.id, request=request)
    return Response(
        content=udf_bytes,
        media_type="application/octet-stream",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


@router.get("/{doc_id}/export-docx")
def export_document_docx(
    doc_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Belge bulunamadı.")
    if not can_user_access_document(db, current_user, doc):
        raise HTTPException(status_code=403, detail="Bu gizli belgeyi dışa aktarma yetkiniz yok.")

    docx_bytes = build_docx(doc.title, doc.full_text)
    filename = _safe_filename(doc.title, ".docx")
    log_audit(db, action="DOCX_EXPORT", user=current_user, target_type=doc.library_type, target_id=doc.id, request=request)
    return Response(
        content=docx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": _content_disposition(filename)},
    )
