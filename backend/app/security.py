import base64
import hashlib
import io
import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt
import pyotp
import qrcode
import qrcode.image.svg
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.config import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    JWT_ALGORITHM,
    JWT_SECRET,
    MASTER_KEY_BYTES,
    REFRESH_TOKEN_EXPIRE_DAYS,
)

# Sistemde yalnızca 3 rol bulunur (Yönetici, Avukat, Stajyer)
VALID_ROLES = {"admin", "lawyer", "intern"}
ROLE_LABELS = {
    "admin": "Yönetici (Ortak)",
    "lawyer": "Avukat",
    "intern": "Stajyer",
}

try:
    from argon2 import PasswordHasher
    from argon2.exceptions import VerifyMismatchError

    _ph = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
    _USE_ARGON2 = True
except Exception:
    _ph = None
    _USE_ARGON2 = False


def hash_password(password: str) -> str:
    if _USE_ARGON2 and _ph is not None:
        return _ph.hash(password)
    salt = os.urandom(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return "scrypt$" + base64.b64encode(salt).decode("ascii") + "$" + base64.b64encode(dk).decode("ascii")


def verify_password(password: str, password_hash: str) -> bool:
    if password_hash.startswith("scrypt$"):
        try:
            _, salt_b64, dk_b64 = password_hash.split("$", 2)
            salt = base64.b64decode(salt_b64)
            expected = base64.b64decode(dk_b64)
            actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
            return secrets.compare_digest(actual, expected)
        except Exception:
            return False
    if _USE_ARGON2 and _ph is not None:
        try:
            return _ph.verify(password_hash, password)
        except VerifyMismatchError:
            return False
        except Exception:
            return False
    return False


def sha256_hex(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return hashlib.sha256(data).hexdigest()


# --- AES-256-GCM Zarf Şifreleme (Envelope Encryption) ---
_kek_cipher = AESGCM(MASTER_KEY_BYTES)


def encrypt_secret(plaintext: str) -> str:
    nonce = os.urandom(12)
    ct = _kek_cipher.encrypt(nonce, plaintext.encode("utf-8"), None)
    return base64.urlsafe_b64encode(nonce + ct).decode("ascii")


def decrypt_secret(token: str) -> str:
    raw = base64.urlsafe_b64decode(token.encode("ascii"))
    nonce, ct = raw[:12], raw[12:]
    return _kek_cipher.decrypt(nonce, ct, None).decode("utf-8")


def encrypt_vault_bytes(plaintext: bytes) -> tuple[bytes, str]:
    """Dosya için benzersiz 256-bit DEK üretir, veriyi AES-256-GCM ile şifreler, DEK'i KEK ile sarar."""
    dek = os.urandom(32)
    data_nonce = os.urandom(12)
    ciphertext = AESGCM(dek).encrypt(data_nonce, plaintext, None)

    dek_nonce = os.urandom(12)
    wrapped_dek = _kek_cipher.encrypt(dek_nonce, dek, None)
    wrapped_dek_b64 = base64.urlsafe_b64encode(dek_nonce + wrapped_dek).decode("ascii")
    return data_nonce + ciphertext, wrapped_dek_b64


def decrypt_vault_bytes(blob: bytes, wrapped_dek_b64: str) -> bytes:
    wrapped_raw = base64.urlsafe_b64decode(wrapped_dek_b64.encode("ascii"))
    dek_nonce, wrapped_dek = wrapped_raw[:12], wrapped_raw[12:]
    dek = _kek_cipher.decrypt(dek_nonce, wrapped_dek, None)

    data_nonce, ciphertext = blob[:12], blob[12:]
    return AESGCM(dek).decrypt(data_nonce, ciphertext, None)


# --- JWT & Oturum Tokenları ---
def create_access_token(user_id: str, role: str, session_id: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "role": role,
        "sid": session_id,
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def create_temp_2fa_token(user_id: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "type": "2fa_pending",
        "iat": now,
        "exp": now + timedelta(minutes=5),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def decode_token(token: str) -> dict:
    return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])


def generate_refresh_token() -> tuple[str, str, datetime]:
    raw_token = secrets.token_urlsafe(48)
    token_hash = sha256_hex(raw_token)
    expires_at = datetime.now(timezone.utc) + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    return raw_token, token_hash, expires_at


def generate_invite_token() -> tuple[str, str]:
    raw_token = secrets.token_urlsafe(32)
    return raw_token, sha256_hex(raw_token)


_INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def normalize_invite_code(code: str) -> str:
    return "".join(ch for ch in (code or "").strip().upper() if ch.isalnum() or ch == "-")


def generate_invite_code() -> tuple[str, str]:
    part1 = "".join(secrets.choice(_INVITE_ALPHABET) for _ in range(4))
    part2 = "".join(secrets.choice(_INVITE_ALPHABET) for _ in range(4))
    code = f"ATA-{part1}-{part2}"
    return code, sha256_hex(code)


# --- 2FA (TOTP) ---
def generate_totp_secret() -> str:
    return pyotp.random_base32()


def verify_totp_code(secret: str, code: str) -> bool:
    clean = "".join(ch for ch in code if ch.isdigit())
    if len(clean) != 6:
        return False
    totp = pyotp.TOTP(secret)
    return totp.verify(clean, valid_window=1)


def build_totp_qr_svg(email: str, secret: str) -> str:
    uri = pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name="AtaHukuk")
    img = qrcode.make(uri, image_factory=qrcode.image.svg.SvgPathImage)
    buf = io.BytesIO()
    img.save(buf)
    svg_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/svg+xml;base64,{svg_b64}"
