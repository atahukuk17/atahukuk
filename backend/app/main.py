from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import CORS_ORIGINS, TESSERACT_CMD
from app.database import init_db
from app.routers import admin, auth, bridge, deadlines, documents, drafts, legal_agent, precedents


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="AtaHukuk API",
    version="3.1.0-legal-agent",
    description="AtaHukuk Şifreli Dilekçe Arşivi, .udf / .tif Motoru, Kaynak Kütüphanesi, LangGraph Akıl Yürüten Hukuk Asistanı ve Kesin Süre Hesaplayıcı",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(documents.router)
app.include_router(admin.router)
app.include_router(bridge.router)
app.include_router(drafts.router)
app.include_router(precedents.router)
app.include_router(deadlines.router)
app.include_router(legal_agent.router)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "app": "AtaHukuk",
        "phase": "Faz 3 + Legal Agent",
        "tesseract_ready": bool(TESSERACT_CMD),
    }
