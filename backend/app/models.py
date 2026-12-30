import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, LargeBinary, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(128), nullable=False)
    email: Mapped[str] = mapped_column(String(180), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    # Yalnızca: admin (Yönetici), lawyer (Avukat), intern (Stajyer)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="lawyer")
    totp_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    totp_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class Invitation(Base):
    __tablename__ = "invitations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(180), index=True, nullable=False, default="")
    full_name: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="lawyer")
    invite_code: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    max_uses: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    used_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    invited_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class UserSession(Base):
    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    refresh_token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    ip_address: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    user_agent: Mapped[str] = mapped_column(String(256), default="", nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class Document(Base):
    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # "petition" (Dilekçe Arşivi) | "source" (Hukuki Kaynak Kütüphanesi)
    library_type: Mapped[str] = mapped_column(String(24), index=True, nullable=False, default="petition")
    title: Mapped[str] = mapped_column(String(300), index=True, nullable=False)
    original_filename: Mapped[str] = mapped_column(String(300), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(120), default="application/octet-stream", nullable=False)
    file_ext: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    # AES-256-GCM şifreli dosya kasası referansları (+ bulutta kalıcılık için DB blob yedeği)
    encrypted_path: Mapped[str] = mapped_column(String(300), nullable=False)
    encrypted_dek: Mapped[str] = mapped_column(Text, nullable=False)
    encrypted_blob: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True, deferred=True)
    sha256_hash: Mapped[str] = mapped_column(String(64), index=True, nullable=False)

    # Ayrıştırılmış metin
    full_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    normalized_title: Mapped[str] = mapped_column(Text, default="", nullable=False)
    normalized_content: Mapped[str] = mapped_column(Text, default="", nullable=False)

    # Hukuki üst veriler
    law_branch: Mapped[str] = mapped_column(String(80), index=True, default="Genel", nullable=False)
    doc_subtype: Mapped[str] = mapped_column(String(80), index=True, default="Dilekçe", nullable=False)
    court_name: Mapped[str] = mapped_column(String(180), default="", nullable=False)
    case_number: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    source_author: Mapped[str] = mapped_column(String(180), default="", nullable=False)
    # Kaynak kütüphanesi alt kategorisi: "mevzuat" | "doktrin" | "makale" | "ictihat" | ""
    source_category: Mapped[str] = mapped_column(String(40), index=True, default="", nullable=False)
    page_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    ocr_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    is_confidential: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)

    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    chunks: Mapped[list["DocumentChunk"]] = relationship(
        back_populates="document", cascade="all, delete-orphan", order_by="DocumentChunk.chunk_index"
    )
    permissions: Mapped[list["DocumentPermission"]] = relationship(
        back_populates="document", cascade="all, delete-orphan"
    )


class DocumentChunk(Base):
    __tablename__ = "document_chunks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    document_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("documents.id", ondelete="CASCADE"), index=True, nullable=False
    )
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    article_ref: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    heading: Mapped[str] = mapped_column(String(240), default="", nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    normalized_content: Mapped[str] = mapped_column(Text, default="", nullable=False)

    document: Mapped["Document"] = relationship(back_populates="chunks")


class DocumentPermission(Base):
    __tablename__ = "document_permissions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    document_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("documents.id", ondelete="CASCADE"), index=True, nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    access_level: Mapped[str] = mapped_column(String(20), default="read", nullable=False)
    granted_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    document: Mapped["Document"] = relationship(back_populates="permissions")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    username_snapshot: Mapped[str] = mapped_column(String(64), default="sistem", nullable=False)
    action: Mapped[str] = mapped_column(String(48), index=True, nullable=False)
    target_type: Mapped[str] = mapped_column(String(48), default="", nullable=False)
    target_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    ip_address: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    details_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True, nullable=False)


class AIProviderConfig(Base):
    __tablename__ = "ai_provider_configs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # "gemini" | "openai" | "anthropic" | "deepseek" | "openai_compatible"
    provider_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(100), nullable=False)
    base_url: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    api_key_enc: Mapped[str] = mapped_column(Text, default="", nullable=False)
    model_name: Mapped[str] = mapped_column(String(120), nullable=False)
    # "drafting" | "classification" | "general"
    task_role: Mapped[str] = mapped_column(String(32), default="general", nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)


class Draft(Base):
    __tablename__ = "drafts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    law_branch: Mapped[str] = mapped_column(String(80), default="Genel", nullable=False)
    doc_subtype: Mapped[str] = mapped_column(String(80), default="Dilekçe", nullable=False)
    court_name: Mapped[str] = mapped_column(String(180), default="", nullable=False)
    case_number: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    # "draft" | "review" | "approved"
    status: Mapped[str] = mapped_column(String(24), default="draft", index=True, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    review_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    citations_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    reviewed_by: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, index=True, nullable=False)

    versions: Mapped[list["DraftVersion"]] = relationship(
        back_populates="draft", cascade="all, delete-orphan", order_by="DraftVersion.version_number.desc()"
    )


class DraftVersion(Base):
    __tablename__ = "draft_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    draft_id: Mapped[str] = mapped_column(String(36), ForeignKey("drafts.id", ondelete="CASCADE"), index=True, nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    note: Mapped[str] = mapped_column(String(240), default="", nullable=False)
    saved_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    draft: Mapped["Draft"] = relationship(back_populates="versions")


class LegalClause(Base):
    __tablename__ = "legal_clauses"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    category: Mapped[str] = mapped_column(String(80), index=True, default="Usul İtirazları", nullable=False)
    law_branch: Mapped[str] = mapped_column(String(80), default="Genel", nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_by: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class Precedent(Base):
    __tablename__ = "precedents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # "Yargıtay" | "UYAP Emsal / BAM" | "Danıştay" | "Anayasa Mahkemesi" | "İlk Derece"
    court_type: Mapped[str] = mapped_column(String(60), index=True, default="Yargıtay", nullable=False)
    chamber: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    esas_no: Mapped[str] = mapped_column(String(60), index=True, default="", nullable=False)
    karar_no: Mapped[str] = mapped_column(String(60), index=True, default="", nullable=False)
    karar_tarihi: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    law_branch: Mapped[str] = mapped_column(String(80), index=True, default="Genel", nullable=False)
    subject_summary: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    full_text: Mapped[str] = mapped_column(Text, nullable=False)
    normalized_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # "lehe" | "aleyhe" | "notr"
    client_side: Mapped[str] = mapped_column(String(20), default="lehe", nullable=False)
    source_origin: Mapped[str] = mapped_column(String(80), default="Yargıtay Karar Arama", nullable=False)
    source_url: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    is_verified: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True, nullable=False)


class Deadline(Base):
    __tablename__ = "deadlines"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    case_number: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    court_name: Mapped[str] = mapped_column(String(180), default="", nullable=False)
    law_type: Mapped[str] = mapped_column(String(40), default="HMK", nullable=False)
    rule_label: Mapped[str] = mapped_column(String(140), default="", nullable=False)
    notification_date: Mapped[str] = mapped_column(String(16), nullable=False)  # YYYY-MM-DD
    due_date: Mapped[str] = mapped_column(String(16), index=True, nullable=False)  # YYYY-MM-DD
    adli_tatil_applied: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    holiday_shifted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    explanation: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # "aktif" | "tamamlandi"
    status: Mapped[str] = mapped_column(String(24), index=True, default="aktif", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

