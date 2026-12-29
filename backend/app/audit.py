import json
from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from app.models import AuditLog, User


def get_client_ip(request: Request | None) -> str:
    if request is None:
        return ""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else ""


def log_audit(
    db: Session,
    action: str,
    user: User | None = None,
    username_fallback: str = "anonim",
    target_type: str = "",
    target_id: str = "",
    request: Request | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    entry = AuditLog(
        user_id=user.id if user else None,
        username_snapshot=user.username if user else username_fallback,
        action=action,
        target_type=target_type,
        target_id=target_id,
        ip_address=get_client_ip(request),
        details_json=json.dumps(details or {}, ensure_ascii=False),
    )
    db.add(entry)
    db.commit()
