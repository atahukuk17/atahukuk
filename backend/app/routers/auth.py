from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import get_client_ip, log_audit
from app.config import ACCESS_TOKEN_EXPIRE_MINUTES, COOKIE_SECURE, REFRESH_TOKEN_EXPIRE_DAYS
from app.deps import get_current_user, get_db
from app.models import Invitation, User, UserSession
from app.security import (
    ROLE_LABELS,
    VALID_ROLES,
    build_totp_qr_svg,
    create_access_token,
    create_temp_2fa_token,
    decode_token,
    decrypt_secret,
    encrypt_secret,
    generate_refresh_token,
    generate_totp_secret,
    hash_password,
    normalize_invite_code,
    sha256_hex,
    verify_password,
    verify_totp_code,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class SetupRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    full_name: str = Field(min_length=2, max_length=128)
    email: str = Field(min_length=5, max_length=180)
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=2, max_length=180)  # kullanıcı adı veya e-posta
    password: str = Field(min_length=1, max_length=128)


class Verify2FARequest(BaseModel):
    temp_token: str
    code: str


class Enable2FARequest(BaseModel):
    code: str


class Disable2FARequest(BaseModel):
    password: str


class AcceptInviteRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    full_name: str = Field(min_length=2, max_length=128)
    email: str = Field(default="", max_length=180)
    password: str = Field(min_length=8, max_length=128)


class RegisterWithCodeRequest(BaseModel):
    invite_code: str = Field(min_length=4, max_length=128)
    username: str = Field(min_length=3, max_length=64)
    full_name: str = Field(min_length=2, max_length=128)
    email: str = Field(default="", max_length=180)
    password: str = Field(min_length=8, max_length=128)


class RefreshBody(BaseModel):
    refresh_token: str | None = None


def _user_dto(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "email": user.email,
        "role": user.role,
        "role_label": ROLE_LABELS.get(user.role, user.role),
        "totp_enabled": user.totp_enabled,
        "is_active": user.is_active,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


def _issue_session_and_cookies(db: Session, user: User, request: Request, response: Response) -> dict:
    raw_refresh, refresh_hash, expires_at = generate_refresh_token()
    session = UserSession(
        user_id=user.id,
        refresh_token_hash=refresh_hash,
        ip_address=get_client_ip(request),
        user_agent=(request.headers.get("user-agent") or "")[:250],
        expires_at=expires_at,
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    access_token = create_access_token(user.id, user.role, session.id)

    cookie_samesite = "none" if COOKIE_SECURE else "lax"
    response.set_cookie(
        key="ata_access",
        value=access_token,
        httponly=True,
        samesite=cookie_samesite,
        secure=COOKIE_SECURE,
        max_age=60 * ACCESS_TOKEN_EXPIRE_MINUTES,
        path="/",
    )
    response.set_cookie(
        key="ata_refresh",
        value=raw_refresh,
        httponly=True,
        samesite=cookie_samesite,
        secure=COOKIE_SECURE,
        max_age=60 * 60 * 24 * REFRESH_TOKEN_EXPIRE_DAYS,
        path="/",
    )
    return {"access_token": access_token, "refresh_token": raw_refresh, "user": _user_dto(user)}


@router.get("/setup-status")
def setup_status(db: Session = Depends(get_db)):
    count = db.execute(select(func.count(User.id))).scalar_one()
    return {"needs_setup": count == 0}


@router.post("/setup")
def initial_setup(payload: SetupRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    count = db.execute(select(func.count(User.id))).scalar_one()
    if count > 0:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="İlk yönetici kurulumu zaten yapılmış. Yeni kullanıcılar yalnızca yönetici davetiyle eklenebilir.",
        )

    user = User(
        username=payload.username.strip().lower(),
        full_name=payload.full_name.strip(),
        email=payload.email.strip().lower(),
        password_hash=hash_password(payload.password),
        role="admin",
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    log_audit(db, action="INITIAL_SETUP", user=user, target_type="user", target_id=user.id, request=request)
    return _issue_session_and_cookies(db, user, request, response)


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    ident = payload.identifier.strip().lower()
    user = db.execute(
        select(User).where(or_(User.username == ident, User.email == ident))
    ).scalar_one_or_none()

    if not user or not verify_password(payload.password, user.password_hash):
        log_audit(
            db,
            action="LOGIN_FAIL",
            user=user,
            username_fallback=ident[:60],
            target_type="auth",
            request=request,
            details={"reason": "invalid_credentials"},
        )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Kullanıcı adı veya parola hatalı.")

    if not user.is_active:
        log_audit(
            db,
            action="LOGIN_FAIL",
            user=user,
            target_type="auth",
            request=request,
            details={"reason": "inactive_user"},
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Hesabınız yönetici tarafından pasife alınmış.")

    if user.totp_enabled and user.totp_secret_enc:
        temp_token = create_temp_2fa_token(user.id)
        return {"requires_2fa": True, "temp_token": temp_token}

    log_audit(db, action="LOGIN", user=user, target_type="auth", request=request)
    result = _issue_session_and_cookies(db, user, request, response)
    result["requires_2fa"] = False
    return result


@router.post("/verify-2fa")
def verify_2fa(payload: Verify2FARequest, request: Request, response: Response, db: Session = Depends(get_db)):
    try:
        data = decode_token(payload.temp_token)
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="2FA doğrulama süresi doldu. Lütfen tekrar giriş yapın.")

    if data.get("type") != "2fa_pending":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Geçersiz 2FA belirteci.")

    user = db.get(User, data.get("sub"))
    if not user or not user.is_active or not user.totp_secret_enc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Kullanıcı doğrulanamadı.")

    secret = decrypt_secret(user.totp_secret_enc)
    if not verify_totp_code(secret, payload.code):
        log_audit(db, action="LOGIN_2FA_FAIL", user=user, target_type="auth", request=request)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="6 haneli doğrulama kodu hatalı.")

    log_audit(db, action="LOGIN_2FA_OK", user=user, target_type="auth", request=request)
    return _issue_session_and_cookies(db, user, request, response)


@router.post("/refresh")
def refresh_token(
    request: Request,
    response: Response,
    payload: RefreshBody | None = Body(default=None),
    db: Session = Depends(get_db),
):
    raw_refresh = request.cookies.get("ata_refresh") or (payload.refresh_token if payload else None)
    if not raw_refresh:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Yenileme oturumu bulunamadı.")

    r_hash = sha256_hex(raw_refresh)
    sess = db.execute(select(UserSession).where(UserSession.refresh_token_hash == r_hash)).scalar_one_or_none()
    if not sess or sess.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Oturum geçersiz.")

    now = datetime.now(timezone.utc)
    expires = sess.expires_at if sess.expires_at.tzinfo else sess.expires_at.replace(tzinfo=timezone.utc)
    if expires < now:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Oturum süresi dolmuş.")

    user = db.get(User, sess.user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Hesap pasif.")

    # Sürekli aktif kullanımda oturum ömrünü otomatik uzat (sliding 30 gün)
    sess.expires_at = now + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    db.commit()

    access_token = create_access_token(user.id, user.role, sess.id)
    cookie_samesite = "none" if COOKIE_SECURE else "lax"
    response.set_cookie(
        key="ata_access",
        value=access_token,
        httponly=True,
        samesite=cookie_samesite,
        secure=COOKIE_SECURE,
        max_age=60 * ACCESS_TOKEN_EXPIRE_MINUTES,
        path="/",
    )
    response.set_cookie(
        key="ata_refresh",
        value=raw_refresh,
        httponly=True,
        samesite=cookie_samesite,
        secure=COOKIE_SECURE,
        max_age=60 * 60 * 24 * REFRESH_TOKEN_EXPIRE_DAYS,
        path="/",
    )
    return {"access_token": access_token, "refresh_token": raw_refresh, "user": _user_dto(user)}


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    payload: RefreshBody | None = Body(default=None),
    db: Session = Depends(get_db),
):
    raw_refresh = request.cookies.get("ata_refresh") or (payload.refresh_token if payload else None)
    user = None
    if raw_refresh:
        sess = db.execute(
            select(UserSession).where(UserSession.refresh_token_hash == sha256_hex(raw_refresh))
        ).scalar_one_or_none()
        if sess and sess.revoked_at is None:
            sess.revoked_at = datetime.now(timezone.utc)
            user = db.get(User, sess.user_id)
            db.commit()

    response.delete_cookie("ata_access", path="/")
    response.delete_cookie("ata_refresh", path="/")
    if user:
        log_audit(db, action="LOGOUT", user=user, target_type="auth", request=request)
    return {"ok": True}


@router.get("/me")
def me(current_user: User = Depends(get_current_user)):
    return {"user": _user_dto(current_user)}


@router.post("/2fa/setup")
def setup_2fa(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    secret = generate_totp_secret()
    current_user.totp_secret_enc = encrypt_secret(secret)
    current_user.totp_enabled = False
    db.commit()
    qr_svg = build_totp_qr_svg(current_user.email, secret)
    return {"secret": secret, "qr_svg": qr_svg}


@router.post("/2fa/enable")
def enable_2fa(
    payload: Enable2FARequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not current_user.totp_secret_enc:
        raise HTTPException(status_code=400, detail="Önce 2FA kurulumunu başlatmalısınız.")
    secret = decrypt_secret(current_user.totp_secret_enc)
    if not verify_totp_code(secret, payload.code):
        raise HTTPException(status_code=400, detail="6 haneli doğrulama kodu hatalı.")

    current_user.totp_enabled = True
    db.commit()
    log_audit(db, action="2FA_ENABLED", user=current_user, target_type="user", target_id=current_user.id, request=request)
    return {"ok": True, "totp_enabled": True}


@router.post("/2fa/disable")
def disable_2fa(
    payload: Disable2FARequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="Parolanız hatalı.")
    current_user.totp_enabled = False
    current_user.totp_secret_enc = None
    db.commit()
    log_audit(db, action="2FA_DISABLED", user=current_user, target_type="user", target_id=current_user.id, request=request)
    return {"ok": True, "totp_enabled": False}


def _find_valid_invitation(db: Session, raw_code_or_token: str) -> Invitation:
    raw = (raw_code_or_token or "").strip()
    norm = normalize_invite_code(raw)
    hashes = list({sha256_hex(raw), sha256_hex(norm)})
    inv = db.execute(select(Invitation).where(Invitation.token_hash.in_(hashes))).scalar_one_or_none()
    if not inv:
        raise HTTPException(status_code=404, detail="Davet kodu geçersiz.")
    max_uses = getattr(inv, "max_uses", 1) or 1
    used_count = getattr(inv, "used_count", 0) or 0
    if used_count >= max_uses or (max_uses == 1 and inv.accepted_at is not None):
        raise HTTPException(status_code=404, detail="Bu davet kodunun kullanım hakkı dolmuş.")
    expires = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
    if expires < datetime.now(timezone.utc):
        raise HTTPException(status_code=410, detail="Davet kodunun süresi dolmuş.")
    if inv.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail="Geçersiz rol tanımı.")
    return inv


def _complete_invitation_signup(
    db: Session,
    inv: Invitation,
    username_raw: str,
    full_name_raw: str,
    email_raw: str,
    password_raw: str,
    request: Request,
    response: Response,
) -> dict:
    username = username_raw.strip().lower()
    if not username or len(username) < 3:
        raise HTTPException(status_code=400, detail="Kullanıcı adı en az 3 karakter olmalıdır.")

    final_email = (inv.email or "").strip().lower() or (email_raw or "").strip().lower() or f"{username}@atahukuk.local"
    existing = db.execute(
        select(User).where(or_(User.username == username, User.email == final_email))
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="Bu kullanıcı adı veya e-posta adresi zaten kayıtlı.")

    user = User(
        username=username,
        full_name=full_name_raw.strip(),
        email=final_email,
        password_hash=hash_password(password_raw),
        role=inv.role,
        is_active=True,
    )
    inv.used_count = (getattr(inv, "used_count", 0) or 0) + 1
    if inv.used_count >= (getattr(inv, "max_uses", 1) or 1):
        inv.accepted_at = datetime.now(timezone.utc)
    db.add(user)
    db.commit()
    db.refresh(user)

    log_audit(
        db,
        action="INVITE_ACCEPTED",
        user=user,
        target_type="invitation",
        target_id=inv.id,
        request=request,
        details={"role": user.role, "invite_code": getattr(inv, "invite_code", "")},
    )
    return _issue_session_and_cookies(db, user, request, response)


@router.get("/invite/{token}")
def inspect_invite(token: str, db: Session = Depends(get_db)):
    inv = _find_valid_invitation(db, token)
    return {
        "email": inv.email,
        "full_name": inv.full_name,
        "role": inv.role,
        "role_label": ROLE_LABELS.get(inv.role, inv.role),
        "invite_code": getattr(inv, "invite_code", ""),
        "remaining_uses": max(0, (getattr(inv, "max_uses", 1) or 1) - (getattr(inv, "used_count", 0) or 0)),
        "expires_at": inv.expires_at.isoformat(),
    }


@router.post("/invite/{token}/accept")
def accept_invite(
    token: str,
    payload: AcceptInviteRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    inv = _find_valid_invitation(db, token)
    return _complete_invitation_signup(
        db=db,
        inv=inv,
        username_raw=payload.username,
        full_name_raw=payload.full_name,
        email_raw=payload.email,
        password_raw=payload.password,
        request=request,
        response=response,
    )


@router.post("/register-with-code")
def register_with_code(
    payload: RegisterWithCodeRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    inv = _find_valid_invitation(db, payload.invite_code)
    return _complete_invitation_signup(
        db=db,
        inv=inv,
        username_raw=payload.username,
        full_name_raw=payload.full_name,
        email_raw=payload.email,
        password_raw=payload.password,
        request=request,
        response=response,
    )
