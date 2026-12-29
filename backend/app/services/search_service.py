import json
import re
from datetime import datetime, timezone

from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.orm import Session, defer

from app.config import DATABASE_URL
from app.models import Document, DocumentPermission, User
from app.services.text_utils import extract_snippet, turkish_normalize

_IS_SQLITE = DATABASE_URL.startswith("sqlite")


def index_document_fts(db: Session, doc: Document) -> None:
    if not _IS_SQLITE:
        return
    tags_list = json.loads(doc.tags_json or "[]")
    tags_str = " ".join(str(t) for t in tags_list)
    db.execute(text("DELETE FROM documents_fts WHERE doc_id = :doc_id"), {"doc_id": doc.id})
    db.execute(
        text(
            """
            INSERT INTO documents_fts (doc_id, title, content, norm_title, norm_content, tags)
            VALUES (:doc_id, :title, :content, :norm_title, :norm_content, :tags)
            """
        ),
        {
            "doc_id": doc.id,
            "title": doc.title or "",
            "content": doc.full_text or "",
            "norm_title": doc.normalized_title or "",
            "norm_content": doc.normalized_content or "",
            "tags": f"{tags_str} {turkish_normalize(tags_str)}".strip(),
        },
    )


def remove_document_fts(db: Session, doc_id: str) -> None:
    if not _IS_SQLITE:
        return
    db.execute(text("DELETE FROM documents_fts WHERE doc_id = :doc_id"), {"doc_id": doc_id})


def _build_fts_match_expr(query: str, mode: str) -> str | None:
    norm = turkish_normalize(query)
    # Alfanümerik kelimeleri çıkar (ör. "2024/112" -> ["2024", "112"])
    tokens = [t for t in re.findall(r"[a-z0-9]+", norm) if len(t) >= 2]
    if not tokens:
        return None

    col_exprs: list[str] = []
    for tok in tokens[:12]:
        term = f'"{tok}"*'
        if mode == "title":
            col_exprs.append(f"(title : {term} OR norm_title : {term})")
        elif mode == "content":
            col_exprs.append(f"(content : {term} OR norm_content : {term})")
        else:
            col_exprs.append(f"(title : {term} OR norm_title : {term} OR content : {term} OR norm_content : {term} OR tags : {term})")

    return " AND ".join(col_exprs)


def can_user_access_document(db: Session, user: User, doc: Document) -> bool:
    if not doc.is_confidential:
        return True
    if user.role == "admin" or doc.created_by == user.id:
        return True
    perm = db.execute(
        select(DocumentPermission).where(
            and_(DocumentPermission.document_id == doc.id, DocumentPermission.user_id == user.id)
        )
    ).scalar_one_or_none()
    return perm is not None


def search_documents(
    db: Session,
    user: User,
    q: str = "",
    mode: str = "both",  # "title" | "content" | "both"
    library_type: str | None = None,
    law_branch: str | None = None,
    doc_subtype: str | None = None,
    source_category: str | None = None,
    file_ext: str | None = None,
    year: int | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[tuple[Document, str]], int]:
    """
    Başlık / İçerik / Her İkisi hibrit Türkçe arama + gizlilik yetki filtresi.
    Dönüş: ([(Document, snippet), ...], toplam_eslesme)
    """
    q_clean = (q or "").strip()
    mode = mode if mode in {"title", "content", "both"} else "both"

    ranked_ids: list[str] | None = None
    if q_clean and _IS_SQLITE:
        fts_expr = _build_fts_match_expr(q_clean, mode)
        if fts_expr:
            try:
                rows = db.execute(
                    text(
                        """
                        SELECT doc_id
                        FROM documents_fts
                        WHERE documents_fts MATCH :expr
                        ORDER BY bm25(documents_fts, 4.0, 1.0, 4.0, 1.0, 1.5)
                        LIMIT 500
                        """
                    ),
                    {"expr": fts_expr},
                ).fetchall()
                ranked_ids = [r[0] for r in rows]
            except Exception:
                ranked_ids = None

    # Liste ve arama hızını korumak için büyük binary blob ve gereksiz metin sütunlarını ertele
    load_opts = [defer(Document.encrypted_blob), defer(Document.normalized_content)]
    if not q_clean or mode == "title":
        load_opts.append(defer(Document.full_text))

    stmt = select(Document).options(*load_opts)

    # Gizli dosya erişim kontrolü
    if user.role != "admin":
        allowed_conf_ids = select(DocumentPermission.document_id).where(DocumentPermission.user_id == user.id)
        stmt = stmt.where(
            or_(
                Document.is_confidential.is_(False),
                Document.created_by == user.id,
                Document.id.in_(allowed_conf_ids),
            )
        )

    if library_type:
        stmt = stmt.where(Document.library_type == library_type)
    if law_branch:
        stmt = stmt.where(Document.law_branch == law_branch)
    if doc_subtype:
        stmt = stmt.where(Document.doc_subtype == doc_subtype)
    if source_category:
        stmt = stmt.where(Document.source_category == source_category)
    if file_ext:
        ext_norm = file_ext if file_ext.startswith(".") else f".{file_ext}"
        stmt = stmt.where(Document.file_ext == ext_norm.lower())
    if year:
        start_dt = datetime(year, 1, 1, tzinfo=timezone.utc)
        end_dt = datetime(year + 1, 1, 1, tzinfo=timezone.utc)
        stmt = stmt.where(Document.created_at >= start_dt, Document.created_at < end_dt)

    if q_clean:
        norm_q = f"%{turkish_normalize(q_clean)}%"
        if ranked_ids is not None and len(ranked_ids) > 0:
            stmt = stmt.where(Document.id.in_(ranked_ids))
        else:
            # FTS eşleşmediyse (ör. tek karakter, noktalama, dosya no) LIKE fallback
            if mode == "title":
                stmt = stmt.where(Document.normalized_title.like(norm_q))
            elif mode == "content":
                stmt = stmt.where(Document.normalized_content.like(norm_q))
            else:
                stmt = stmt.where(
                    or_(
                        Document.normalized_title.like(norm_q),
                        Document.normalized_content.like(norm_q),
                        Document.case_number.ilike(f"%{q_clean}%"),
                    )
                )

    if not q_clean:
        # Arama yoksa doğrudan veritabanında say ve sayfala (hızlı ve düşük bellek)
        count_stmt = select(func.count()).select_from(stmt.subquery())
        total = int(db.execute(count_stmt).scalar_one() or 0)
        page_docs = list(
            db.execute(stmt.order_by(Document.created_at.desc()).limit(limit).offset(offset)).scalars().all()
        )
        return [(doc, doc.summary or doc.title) for doc in page_docs], total

    all_docs = list(db.execute(stmt.order_by(Document.created_at.desc())).scalars().all())

    if ranked_ids:
        order_map = {doc_id: i for i, doc_id in enumerate(ranked_ids)}
        all_docs.sort(key=lambda d: order_map.get(d.id, 999999))

    total = len(all_docs)
    page_docs = all_docs[offset : offset + limit]
    results: list[tuple[Document, str]] = []
    for doc in page_docs:
        snippet_source = doc.title if mode == "title" else (doc.full_text or doc.summary or doc.title)
        results.append((doc, extract_snippet(snippet_source, q_clean)))

    return results, total
