import base64
import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent  # D:\AtaHukuk
BACKEND_DIR = BASE_DIR / "backend"
VAULT_DIR = BASE_DIR / "vault"
DATA_DIR = BASE_DIR / "data"
ENV_FILE = BASE_DIR / ".env"

VAULT_DIR.mkdir(parents=True, exist_ok=True)
DATA_DIR.mkdir(parents=True, exist_ok=True)


def _load_or_create_env() -> dict[str, str]:
    values: dict[str, str] = {}
    if ENV_FILE.exists():
        for raw_line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            values[k.strip()] = v.strip().strip('"').strip("'")

    changed = False
    if "ATAHUKUK_MASTER_KEY" not in values:
        values["ATAHUKUK_MASTER_KEY"] = base64.urlsafe_b64encode(os.urandom(32)).decode("ascii")
        changed = True
    if "ATAHUKUK_JWT_SECRET" not in values:
        values["ATAHUKUK_JWT_SECRET"] = secrets.token_hex(48)
        changed = True
    if "ATAHUKUK_CORS_ORIGINS" not in values:
        values["ATAHUKUK_CORS_ORIGINS"] = "http://localhost:3000,http://127.0.0.1:3000"
        changed = True

    if changed:
        lines = [
            "# AtaHukuk Yerel Güvenlik Anahtarları (ASLA PAYLAŞMAYIN / GIT'E EKLEMEYİN)",
            f'ATAHUKUK_MASTER_KEY={values["ATAHUKUK_MASTER_KEY"]}',
            f'ATAHUKUK_JWT_SECRET={values["ATAHUKUK_JWT_SECRET"]}',
            f'ATAHUKUK_CORS_ORIGINS={values["ATAHUKUK_CORS_ORIGINS"]}',
        ]
        if "TESSERACT_CMD" in values:
            lines.append(f'TESSERACT_CMD={values["TESSERACT_CMD"]}')
        if "DATABASE_URL" in values:
            lines.append(f'DATABASE_URL={values["DATABASE_URL"]}')
        ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")

    for k, v in values.items():
        os.environ.setdefault(k, v)
    return values


_ENV = _load_or_create_env()


def _detect_tesseract() -> str | None:
    env_cmd = os.environ.get("TESSERACT_CMD")
    if env_cmd and Path(env_cmd).exists():
        return env_cmd
    candidates = [
        r"D:\tesseract\tesseract.exe",
        r"D:\Tesseract-OCR\tesseract.exe",
        r"D:\Programs\Tesseract-OCR\tesseract.exe",
        r"C:\Program Files\Tesseract-OCR\tesseract.exe",
        r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
    ]
    for path in candidates:
        if Path(path).exists():
            return path
    return None


DATABASE_URL: str = os.environ.get(
    "DATABASE_URL", f"sqlite:///{(DATA_DIR / 'atahukuk.db').as_posix()}"
)
MASTER_KEY_BYTES: bytes = base64.urlsafe_b64decode(os.environ["ATAHUKUK_MASTER_KEY"])
JWT_SECRET: str = os.environ["ATAHUKUK_JWT_SECRET"]
JWT_ALGORITHM: str = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 12
REFRESH_TOKEN_EXPIRE_DAYS: int = 30

_raw_origins = os.environ.get("ALLOWED_ORIGINS") or os.environ.get(
    "ATAHUKUK_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
)
CORS_ORIGINS: list[str] = [o.strip() for o in _raw_origins.split(",") if o.strip()]
TESSERACT_CMD: str | None = _detect_tesseract()
MAX_UPLOAD_MB: int = 100

# Opsiyonel bulut / dis servis anahtarlari (yalnizca ortam degiskeninden okunur)
GEMINI_API_KEY: str = os.environ.get("GEMINI_API_KEY", "").strip()
OPENAI_API_KEY: str = os.environ.get("OPENAI_API_KEY", "").strip()
TAVILY_API_KEY: str = os.environ.get("TAVILY_API_KEY", "").strip()
SERPER_API_KEY: str = os.environ.get("SERPER_API_KEY", "").strip()
QDRANT_URL: str = os.environ.get("QDRANT_URL", "").strip().rstrip("/")
QDRANT_API_KEY: str = os.environ.get("QDRANT_API_KEY", "").strip()
COOKIE_SECURE: bool = os.environ.get("COOKIE_SECURE", "false").lower() == "true"
