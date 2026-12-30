import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import log_audit
from app.config import TESSERACT_CMD, VAULT_DIR
from app.deps import get_db, require_roles
from app.models import AuditLog, Document, Invitation, User, UserSession
from app.security import ROLE_LABELS, VALID_ROLES, generate_invite_code
from app.services.doc_parser import SUPPORTED_EXTENSIONS

router = APIRouter(prefix="/api/admin", tags=["admin"])


class CreateInviteRequest(BaseModel):
    email: str = Field(default="", max_length=180)
    full_name: str = Field(default="", max_length=128)
    role: str = Field(default="lawyer")
    max_uses: int = Field(default=1, ge=1, le=50)
    expires_hours: int = Field(default=168, ge=1, le=720)


class UpdateUserRequest(BaseModel):
    role: str | None = None
    is_active: bool | None = None


@router.get("/users")
def list_users(
    _admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    users = list(db.execute(select(User).order_by(User.created_at.asc())).scalars().all())
    now = datetime.now(timezone.utc)
    result = []
    for u in users:
        active_sessions = db.execute(
            select(func.count(UserSession.id)).where(
                UserSession.user_id == u.id,
                UserSession.revoked_at.is_(None),
                UserSession.expires_at > now,
            )
        ).scalar_one()
        result.append(
            {
                "id": u.id,
                "username": u.username,
                "full_name": u.full_name,
                "email": u.email,
                "role": u.role,
                "role_label": ROLE_LABELS.get(u.role, u.role),
                "totp_enabled": u.totp_enabled,
                "is_active": u.is_active,
                "active_sessions": active_sessions,
                "created_at": u.created_at.isoformat() if u.created_at else None,
            }
        )
    return {"users": result, "roles": [{"key": k, "label": v} for k, v in ROLE_LABELS.items()]}


@router.patch("/users/{user_id}")
def update_user(
    user_id: str,
    payload: UpdateUserRequest,
    request: Request,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Kullanıcı bulunamadı.")

    if payload.role is not None:
        if payload.role not in VALID_ROLES:
            raise HTTPException(status_code=400, detail="Geçersiz rol. Yalnızca Yönetici, Avukat veya Stajyer seçilebilir.")
        if target.id == admin.id and payload.role != "admin":
            raise HTTPException(status_code=400, detail="Kendi yöneticilik rolünüzü kaldıramazsınız.")
        target.role = payload.role

    if payload.is_active is not None:
        if target.id == admin.id and not payload.is_active:
            raise HTTPException(status_code=400, detail="Kendi hesabınızı pasife alamazsınız.")
        target.is_active = payload.is_active
        if not payload.is_active:
            # Pasife alınan kullanıcının tüm oturumlarını anında kes
            now = datetime.now(timezone.utc)
            sessions = db.execute(
                select(UserSession).where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))
            ).scalars().all()
            for s in sessions:
                s.revoked_at = now

    db.commit()
    log_audit(
        db,
        action="USER_UPDATE",
        user=admin,
        target_type="user",
        target_id=target.id,
        request=request,
        details={"role": target.role, "is_active": target.is_active},
    )
    return {"ok": True}


@router.post("/users/{user_id}/revoke-sessions")
def revoke_user_sessions(
    user_id: str,
    request: Request,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Kullanıcı bulunamadı.")

    now = datetime.now(timezone.utc)
    sessions = db.execute(
        select(UserSession).where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))
    ).scalars().all()
    for s in sessions:
        s.revoked_at = now
    db.commit()

    log_audit(
        db,
        action="SESSION_REVOKE",
        user=admin,
        target_type="user",
        target_id=target.id,
        request=request,
        details={"revoked_count": len(sessions)},
    )
    return {"ok": True, "revoked_count": len(sessions)}


@router.post("/invitations")
def create_invitation(
    payload: CreateInviteRequest,
    request: Request,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    if payload.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail="Geçersiz rol. Yalnızca Yönetici, Avukat veya Stajyer seçilebilir.")

    email_norm = (payload.email or "").strip().lower()
    if email_norm:
        existing_user = db.execute(select(User).where(User.email == email_norm)).scalar_one_or_none()
        if existing_user:
            raise HTTPException(status_code=409, detail="Bu e-posta adresi zaten sistemde kayıtlı.")

    invite_code, token_hash = generate_invite_code()
    inv = Invitation(
        email=email_norm,
        full_name=payload.full_name.strip(),
        role=payload.role,
        invite_code=invite_code,
        max_uses=payload.max_uses,
        used_count=0,
        token_hash=token_hash,
        invited_by=admin.id,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=payload.expires_hours),
    )
    db.add(inv)
    db.commit()
    db.refresh(inv)

    log_audit(
        db,
        action="INVITE_CREATE",
        user=admin,
        target_type="invitation",
        target_id=inv.id,
        request=request,
        details={"email": inv.email, "role": inv.role, "invite_code": invite_code, "max_uses": inv.max_uses},
    )
    return {
        "invitation": {
            "id": inv.id,
            "email": inv.email,
            "full_name": inv.full_name,
            "role": inv.role,
            "role_label": ROLE_LABELS.get(inv.role, inv.role),
            "invite_code": invite_code,
            "max_uses": inv.max_uses,
            "used_count": inv.used_count,
            "expires_at": inv.expires_at.isoformat(),
            "invite_path": f"/invite?token={invite_code}",
            "token": invite_code,
        }
    }


@router.get("/invitations")
def list_invitations(
    _admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    invs = list(db.execute(select(Invitation).order_by(Invitation.created_at.desc())).scalars().all())
    return {
        "invitations": [
            {
                "id": i.id,
                "email": i.email,
                "full_name": i.full_name,
                "role": i.role,
                "role_label": ROLE_LABELS.get(i.role, i.role),
                "invite_code": getattr(i, "invite_code", ""),
                "max_uses": getattr(i, "max_uses", 1) or 1,
                "used_count": getattr(i, "used_count", 0) or 0,
                "expires_at": i.expires_at.isoformat() if i.expires_at else None,
                "accepted_at": i.accepted_at.isoformat() if i.accepted_at else None,
                "created_at": i.created_at.isoformat() if i.created_at else None,
            }
            for i in invs
        ]
    }


@router.delete("/invitations/{invite_id}")
def delete_invitation(
    invite_id: str,
    request: Request,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    inv = db.get(Invitation, invite_id)
    if not inv:
        raise HTTPException(status_code=404, detail="Davetiye bulunamadı.")
    db.delete(inv)
    db.commit()
    log_audit(db, action="INVITE_DELETE", user=admin, target_type="invitation", target_id=invite_id, request=request)
    return {"ok": True}


@router.get("/audit-logs")
def get_audit_logs(
    action: str | None = Query(default=None),
    username: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    _admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    stmt = select(AuditLog)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if username:
        stmt = stmt.where(AuditLog.username_snapshot.ilike(f"%{username.strip()}%"))

    total = db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one()
    logs = list(db.execute(stmt.order_by(AuditLog.created_at.desc()).offset(offset).limit(limit)).scalars().all())
    return {
        "total": total,
        "logs": [
            {
                "id": l.id,
                "username": l.username_snapshot,
                "action": l.action,
                "target_type": l.target_type,
                "target_id": l.target_id,
                "ip_address": l.ip_address,
                "details": json.loads(l.details_json or "{}"),
                "created_at": l.created_at.isoformat() if l.created_at else None,
            }
            for l in logs
        ],
    }


@router.get("/system-status")
def system_status(
    _admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    vault_files = list(VAULT_DIR.glob("*.enc"))
    vault_bytes = sum(f.stat().st_size for f in vault_files)
    doc_count = db.execute(select(func.count(Document.id))).scalar_one()
    user_count = db.execute(select(func.count(User.id))).scalar_one()
    return {
        "encryption": "AES-256-GCM (Zarf Şifreleme / Envelope Encryption)",
        "password_hashing": "Argon2id",
        "tesseract_available": bool(TESSERACT_CMD),
        "tesseract_path": TESSERACT_CMD or "Bulunamadı",
        "vault_file_count": len(vault_files),
        "vault_size_mb": round(vault_bytes / (1024 * 1024), 2),
        "document_count": doc_count,
        "user_count": user_count,
        "supported_extensions": sorted(SUPPORTED_EXTENSIONS),
    }
