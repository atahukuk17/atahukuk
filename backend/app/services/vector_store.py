"""
AtaHukuk Kalıcı Vektör Depolama Katmanı (vector_store.py)

Ücretsiz hostingde (Render / HF Spaces) yerel diskin sıfırlanmaması için:
- QDRANT_URL ve QDRANT_API_KEY tanımlıysa Qdrant Cloud REST API'ye bağlanır.
- Tanımlı değilse sessizce yerel BM25 + kanun/madde hibrit aramasına (legal_search.py) düşer.
"""

import hashlib
import math
import re

import httpx

from app.config import QDRANT_API_KEY, QDRANT_URL
from app.services.text_utils import turkish_normalize

COLLECTION_NAME = "atahukuk_legal_chunks"
VECTOR_DIM = 256  # Harici embedding anahtarı olmadan da çalışan deterministik hafif özellik vektörü


def is_qdrant_configured() -> bool:
    return bool(QDRANT_URL and QDRANT_API_KEY)


def _hashed_embedding(text: str, dim: int = VECTOR_DIM) -> list[float]:
    """
    Harici ücretli embedding API'si gerektirmeden Türkçe kök/3-gram tabanlı
    L2-normalize yoğun vektör üretir (Qdrant Cloud kalıcı depolama için).
    """
    vec = [0.0] * dim
    norm = turkish_normalize(text)
    tokens = re.findall(r"[a-z0-9]{2,}", norm)
    for tok in tokens:
        stem = tok[:5] if len(tok) > 5 else tok
        h = int(hashlib.blake2b(stem.encode("utf-8"), digest_size=4).hexdigest(), 16)
        vec[h % dim] += 1.0
    mag = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / mag for v in vec]


def _headers() -> dict[str, str]:
    return {"api-key": QDRANT_API_KEY, "Content-Type": "application/json"}


async def ensure_qdrant_collection() -> bool:
    if not is_qdrant_configured():
        return False
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.get(f"{QDRANT_URL}/collections/{COLLECTION_NAME}", headers=_headers())
            if r.status_code == 200:
                return True
            r2 = await client.put(
                f"{QDRANT_URL}/collections/{COLLECTION_NAME}",
                headers=_headers(),
                json={"vectors": {"size": VECTOR_DIM, "distance": "Cosine"}},
            )
            return r2.status_code in (200, 201)
    except Exception:
        return False


async def upsert_chunk_to_qdrant(point_id: str, text: str, payload: dict) -> bool:
    if not is_qdrant_configured():
        return False
    try:
        await ensure_qdrant_collection()
        vec = _hashed_embedding(text)
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.put(
                f"{QDRANT_URL}/collections/{COLLECTION_NAME}/points",
                headers=_headers(),
                json={"points": [{"id": point_id, "vector": vec, "payload": payload}]},
            )
            return r.status_code in (200, 201)
    except Exception:
        return False


async def search_qdrant(query: str, top_k: int = 8) -> list[dict]:
    if not is_qdrant_configured():
        return []
    try:
        vec = _hashed_embedding(query)
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.post(
                f"{QDRANT_URL}/collections/{COLLECTION_NAME}/points/search",
                headers=_headers(),
                json={"vector": vec, "limit": top_k, "with_payload": True},
            )
            if r.status_code != 200:
                return []
            results = []
            for hit in r.json().get("result", []):
                pl = hit.get("payload") or {}
                results.append(
                    {
                        "ref_id": f"qdrant:{hit.get('id')}",
                        "kind": pl.get("kind", "chunk"),
                        "doc_id": pl.get("doc_id", ""),
                        "title": pl.get("title", "Qdrant Kaynağı"),
                        "library_type": pl.get("library_type", "source"),
                        "source_category": pl.get("source_category", ""),
                        "law_branch": pl.get("law_branch", "Genel"),
                        "location_ref": pl.get("location_ref", "Qdrant Cloud"),
                        "excerpt": pl.get("excerpt", ""),
                        "score": round(float(hit.get("score", 0.0)) * 10.0, 2),
                    }
                )
            return results
    except Exception:
        return []
