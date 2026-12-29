from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import log_audit
from app.deps import get_current_user, get_db
from app.models import Deadline, User
from app.services.deadline_service import (
    DEADLINE_PRESETS,
    calculate_legal_deadline,
    detect_durations_in_text,
)

router = APIRouter(prefix="/api/deadlines", tags=["deadlines"])


class CalculateRequest(BaseModel):
    notification_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    amount: int = Field(ge=1, le=3650)
    unit: str = Field(default="weeks", pattern="^(days|weeks|months)$")
    law_type: str = Field(default="HMK")
    adli_tatil_uzatir: bool = True


class DetectTextRequest(BaseModel):
    text: str = Field(min_length=5)


class DeadlineCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=240)
    case_number: str = ""
    court_name: str = ""
    law_type: str = "HMK"
    rule_label: str = ""
    notification_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    amount: int = Field(ge=1, le=3650)
    unit: str = Field(default="weeks", pattern="^(days|weeks|months)$")
    adli_tatil_uzatir: bool = True
    notes: str = ""


class DeadlineUpdateRequest(BaseModel):
    status: str | None = Field(default=None, pattern="^(aktif|tamamlandi)$")
    notes: str | None = None


def _deadline_dto(d: Deadline, user_map: dict[str, str]) -> dict:
    try:
        due = date.fromisoformat(d.due_date)
        days_rem = (due - date.today()).days
        due_tr = due.strftime("%d.%m.%Y")
        notif_tr = date.fromisoformat(d.notification_date).strftime("%d.%m.%Y")
    except Exception:
        days_rem = 0
        due_tr = d.due_date
        notif_tr = d.notification_date

    if d.status == "tamamlandi":
        urgency = "tamamlandi"
    elif days_rem < 0:
        urgency = "gecikti"
    elif days_rem <= 3:
        urgency = "kritik"
    elif days_rem <= 7:
        urgency = "yaklasan"
    else:
        urgency = "normal"

    return {
        "id": d.id,
        "title": d.title,
        "case_number": d.case_number,
        "court_name": d.court_name,
        "law_type": d.law_type,
        "rule_label": d.rule_label,
        "notification_date": d.notification_date,
        "notification_date_tr": notif_tr,
        "due_date": d.due_date,
        "due_date_tr": due_tr,
        "days_remaining": days_rem,
        "urgency": urgency,
        "adli_tatil_applied": d.adli_tatil_applied,
        "holiday_shifted": d.holiday_shifted,
        "explanation": d.explanation,
        "status": d.status,
        "notes": d.notes,
        "created_by_name": user_map.get(d.created_by, ""),
        "created_at": d.created_at.isoformat() if d.created_at else None,
    }


@router.get("/presets")
def get_presets(_user: User = Depends(get_current_user)):
    return {"presets": DEADLINE_PRESETS}


@router.post("/calculate")
def calculate_preview(payload: CalculateRequest, _user: User = Depends(get_current_user)):
    return calculate_legal_deadline(
        notification_date_str=payload.notification_date,
        amount=payload.amount,
        unit=payload.unit,
        law_type=payload.law_type,
        adli_tatil_uzatir=payload.adli_tatil_uzatir,
    )


@router.post("/detect-text")
def detect_from_text(payload: DetectTextRequest, _user: User = Depends(get_current_user)):
    return {"matches": detect_durations_in_text(payload.text)}


@router.get("")
def list_deadlines(
    status: str = Query(default=""),
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(Deadline)
    if status in {"aktif", "tamamlandi"}:
        stmt = stmt.where(Deadline.status == status)
    rows = list(db.execute(stmt.order_by(Deadline.status.asc(), Deadline.due_date.asc())).scalars().all())
    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}
    return {"deadlines": [_deadline_dto(r, user_map) for r in rows]}


@router.post("")
def create_deadline(
    payload: DeadlineCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    calc = calculate_legal_deadline(
        notification_date_str=payload.notification_date,
        amount=payload.amount,
        unit=payload.unit,
        law_type=payload.law_type,
        adli_tatil_uzatir=payload.adli_tatil_uzatir,
    )
    d = Deadline(
        title=payload.title.strip(),
        case_number=payload.case_number.strip(),
        court_name=payload.court_name.strip(),
        law_type=payload.law_type.strip() or "HMK",
        rule_label=payload.rule_label.strip() or f"{payload.amount} {payload.unit}",
        notification_date=calc["notification_date"],
        due_date=calc["due_date"],
        adli_tatil_applied=calc["adli_tatil_applied"],
        holiday_shifted=calc["holiday_shifted"],
        explanation=calc["explanation"],
        status="aktif",
        notes=payload.notes.strip(),
        created_by=current_user.id,
    )
    db.add(d)
    db.commit()
    db.refresh(d)
    log_audit(
        db,
        action="DEADLINE_CREATE",
        user=current_user,
        target_type="deadline",
        target_id=d.id,
        request=request,
        details={"title": d.title, "due_date": d.due_date},
    )
    return {"deadline": _deadline_dto(d, {current_user.id: current_user.full_name})}


@router.patch("/{deadline_id}")
def update_deadline(
    deadline_id: str,
    payload: DeadlineUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    d = db.get(Deadline, deadline_id)
    if not d:
        raise HTTPException(status_code=404, detail="Süre kaydı bulunamadı.")
    if payload.status is not None:
        d.status = payload.status
    if payload.notes is not None:
        d.notes = payload.notes.strip()
    db.commit()
    db.refresh(d)
    user_map = {u.id: u.full_name for u in db.execute(select(User)).scalars().all()}
    log_audit(db, action="DEADLINE_UPDATE", user=current_user, target_type="deadline", target_id=d.id, request=request)
    return {"deadline": _deadline_dto(d, user_map)}


@router.delete("/{deadline_id}")
def delete_deadline(
    deadline_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    d = db.get(Deadline, deadline_id)
    if not d:
        raise HTTPException(status_code=404, detail="Süre kaydı bulunamadı.")
    db.delete(d)
    db.commit()
    log_audit(db, action="DEADLINE_DELETE", user=current_user, target_type="deadline", target_id=deadline_id, request=request)
    return {"ok": True}
