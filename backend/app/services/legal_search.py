"""
AtaHukuk Hibrit Hukuki Arama Motoru (BM25 + Kanun/Madde Eşleştirme + İfade Bonusu)

Not: Harici embedding API'si kullanılmadığı için "hibrit" arama; Türkçe ilk-5-harf kök
kırpmalı (F5 stemming) BM25, kanun kısaltması + madde numarası tam eşleştirmesi ve
ardışık kelime (ifade) bonusunun birleşiminden oluşur. Tamamen yerel çalışır.
"""

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import Document, DocumentChunk, DocumentPermission, Precedent, User
from app.services.text_utils import turkish_normalize

STOPWORDS = {
    "ve", "veya", "ile", "icin", "gibi", "olan", "olarak", "bir", "bu", "su", "o", "da", "de", "ki",
    "daha", "cok", "her", "kadar", "gore", "uzere", "tarafindan", "ilgili", "hakkinda", "ise", "ama",
    "fakat", "ancak", "nedeniyle", "dolayi", "sonra", "once", "olup", "oldugu", "olmasi", "edilen",
    "edildi", "edilmis", "yapilan", "yapildi", "verilen", "verildi", "uzerine", "itibaren", "icinde",
    "tarihinde", "tarihli", "sayili", "nolu", "dosya", "dosyasi", "mahkeme", "mahkemesi", "mahkemenin",
    "muvekkil", "muvekkilimiz", "karar", "kararin", "kararinda", "talep", "talebi", "en", "ne", "mi",
    "mu", "biz", "ben", "siz", "onun", "bunun", "sayin", "dava", "davanin", "davaci", "davali",
}

LAW_ALIASES: dict[str, list[str]] = {
    "tck": ["tck", "5237", "turk ceza kanunu"],
    "cmk": ["cmk", "5271", "ceza muhakemesi"],
    "hmk": ["hmk", "6100", "hukuk muhakemeleri"],
    "tbk": ["tbk", "6098", "borclar kanunu"],
    "tmk": ["tmk", "4721", "medeni kanun"],
    "iik": ["iik", "2004", "icra ve iflas"],
    "ttk": ["ttk", "6102", "ticaret kanunu"],
    "iyuk": ["iyuk", "2577", "idari yargilama"],
    "is": ["4857", "is kanunu"],
    "anayasa": ["anayasa"],
}
_NUM_TO_LAW = {"5237": "tck", "5271": "cmk", "6100": "hmk", "6098": "tbk", "4721": "tmk", "2004": "iik", "6102": "ttk", "2577": "iyuk", "4857": "is"}

_STATUTE_RE = re.compile(
    r"\b(tck|cmk|hmk|tbk|tmk|iik|ttk|iyuk|anayasa|5237|5271|6100|6098|4721|2004|6102|2577|4857)"
    r"(?:\s*sayili\s*[a-z ]{0,40}?kanun(?:u|un)?)?\s*(?:'?(?:nin|nun|in|un))?\s*(?:m\.?|md\.?|madde(?:si)?)?\s*(\d{1,4})\b"
)


def tokenize(text: str) -> list[str]:
    out: list[str] = []
    for t in re.findall(r"[a-z0-9]+", turkish_normalize(text)):
        if len(t) < 2 or t in STOPWORDS:
            continue
        if t.isdigit():
            out.append(t)
        else:
            out.append(t[:5] if len(t) > 5 else t)
    return out


def extract_statutes(text: str) -> list[tuple[str, str]]:
    """'CMK 216', 'TCK m. 62', '5271 sayılı Kanun'un 231. maddesi' -> [('cmk','216'), ...]"""
    found: list[tuple[str, str]] = []
    for m in _STATUTE_RE.finditer(turkish_normalize(text)):
        law = _NUM_TO_LAW.get(m.group(1), m.group(1))
        pair = (law, m.group(2))
        if pair not in found:
            found.append(pair)
    return found


def law_keys_for_title(title_norm: str) -> set[str]:
    keys = set()
    for key, aliases in LAW_ALIASES.items():
        if any(a in title_norm for a in aliases):
            keys.add(key)
    return keys


@dataclass
class IndexItem:
    key: str
    kind: str  # "chunk" | "precedent"
    doc_id: str
    title: str
    library_type: str  # petition | source | precedent
    source_category: str
    law_branch: str
    location_ref: str
    text: str
    article_num: str | None
    law_keys: set[str]
    is_confidential: bool = False
    created_by: str = ""
    year: int | None = None
    client_side: str = ""
    meta: dict = field(default_factory=dict)


class BM25Index:
    def __init__(self, items: list[IndexItem], k1: float = 1.5, b: float = 0.75):
        self.items = items
        self.k1 = k1
        self.b = b
        self.doc_len: list[int] = []
        self.postings: dict[str, list[tuple[int, int]]] = defaultdict(list)
        self.bigrams: list[set[str]] = []
        for idx, it in enumerate(items):
            toks = tokenize(f"{it.title} {it.text}")
            self.doc_len.append(len(toks) or 1)
            for tok, tf in Counter(toks).items():
                self.postings[tok].append((idx, tf))
            self.bigrams.append({f"{toks[i]}_{toks[i + 1]}" for i in range(len(toks) - 1)})
        self.n = len(items)
        self.avgdl = (sum(self.doc_len) / self.n) if self.n else 1.0

    def idf(self, tok: str) -> float:
        df = len(self.postings.get(tok, []))
        return math.log(1 + (self.n - df + 0.5) / (df + 0.5))

    def score(self, q_tokens: list[str]) -> dict[int, tuple[float, set[str]]]:
        scores: dict[int, float] = defaultdict(float)
        matched: dict[int, set[str]] = defaultdict(set)
        for tok in set(q_tokens):
            postings = self.postings.get(tok)
            if not postings:
                continue
            idf = self.idf(tok)
            for idx, tf in postings:
                dl = self.doc_len[idx]
                denom = tf + self.k1 * (1 - self.b + self.b * dl / self.avgdl)
                scores[idx] += idf * (tf * (self.k1 + 1)) / denom
                matched[idx].add(tok)
        # İfade (ardışık kelime) bonusu
        q_bigrams = {f"{q_tokens[i]}_{q_tokens[i + 1]}" for i in range(len(q_tokens) - 1)}
        if q_bigrams:
            for idx in list(scores.keys()):
                hits = len(q_bigrams & self.bigrams[idx])
                if hits:
                    scores[idx] += 1.2 * hits
        return {i: (s, matched[i]) for i, s in scores.items()}


_INDEX_CACHE: dict = {"sig": None, "index": None}


def _index_signature(db: Session) -> tuple:
    return (
        db.execute(select(func.count(DocumentChunk.id))).scalar_one(),
        db.execute(select(func.count(Precedent.id))).scalar_one(),
        str(db.execute(select(func.max(Document.updated_at))).scalar_one()),
        str(db.execute(select(func.max(Precedent.created_at))).scalar_one()),
    )


def _year_from(text: str) -> int | None:
    m = re.search(r"((?:19|20)\d{2})", text or "")
    return int(m.group(1)) if m else None


def _build_index(db: Session) -> BM25Index:
    items: list[IndexItem] = []
    docs = {d.id: d for d in db.execute(select(Document)).scalars().all()}
    for ch in db.execute(select(DocumentChunk)).scalars().all():
        d = docs.get(ch.document_id)
        if not d:
            continue
        art = None
        m = re.search(r"madde\s*(\d{1,4})", turkish_normalize(ch.article_ref or ""))
        if m:
            art = m.group(1)
        loc_parts = [p for p in [ch.article_ref, f"Sayfa {ch.page_number}" if ch.page_number and d.page_count > 1 else ""] if p]
        items.append(
            IndexItem(
                key=f"c:{ch.id}",
                kind="chunk",
                doc_id=d.id,
                title=d.title,
                library_type=d.library_type,
                source_category=d.source_category,
                law_branch=d.law_branch,
                location_ref=" · ".join(loc_parts) or (ch.heading[:60] if ch.heading else "Bölüm"),
                text=ch.content,
                article_num=art,
                law_keys=law_keys_for_title(d.normalized_title or turkish_normalize(d.title)),
                is_confidential=d.is_confidential,
                created_by=d.created_by,
                year=d.created_at.year if d.created_at else None,
            )
        )
    for p in db.execute(select(Precedent)).scalars().all():
        items.append(
            IndexItem(
                key=f"p:{p.id}",
                kind="precedent",
                doc_id=p.id,
                title=f"{p.court_type} {p.chamber}".strip(),
                library_type="precedent",
                source_category="ictihat",
                law_branch=p.law_branch,
                location_ref=f"E. {p.esas_no or '-'}, K. {p.karar_no or '-'}" + (f", T. {p.karar_tarihi}" if p.karar_tarihi else ""),
                text=p.full_text,
                article_num=None,
                law_keys=set(),
                year=_year_from(p.karar_tarihi) or _year_from(p.karar_no),
                client_side=p.client_side,
                meta={"esas_no": p.esas_no, "karar_no": p.karar_no, "karar_tarihi": p.karar_tarihi},
            )
        )
    return BM25Index(items)


def get_index(db: Session) -> BM25Index:
    sig = _index_signature(db)
    if _INDEX_CACHE["sig"] != sig or _INDEX_CACHE["index"] is None:
        _INDEX_CACHE["index"] = _build_index(db)
        _INDEX_CACHE["sig"] = sig
    return _INDEX_CACHE["index"]


def _allowed_confidential_ids(db: Session, user: User) -> set[str]:
    return set(db.execute(select(DocumentPermission.document_id).where(DocumentPermission.user_id == user.id)).scalars().all())


def _best_excerpt(text: str, matched: set[str], radius: int = 320) -> str:
    clean = re.sub(r"\s+", " ", text).strip()
    if len(clean) <= radius * 2:
        return clean
    norm = turkish_normalize(clean)
    best_pos, best_hits = 0, -1
    step = max(80, radius // 2)
    for start in range(0, max(1, len(norm) - radius), step):
        window = norm[start : start + radius * 2]
        hits = sum(1 for t in matched if t in window)
        if hits > best_hits:
            best_hits, best_pos = hits, start
    s = best_pos
    e = min(len(clean), s + radius * 2)
    return ("..." if s > 0 else "") + clean[s:e].strip() + ("..." if e < len(clean) else "")


def hybrid_search(
    db: Session,
    user: User,
    query: str,
    top_k: int = 12,
    include_petitions: bool = True,
    source_categories: list[str] | None = None,
    include_precedents: bool = True,
    max_per_doc: int = 2,
) -> list[dict]:
    index = get_index(db)
    if index.n == 0:
        return []

    cats = set(c.lower() for c in (source_categories or []))
    q_tokens = tokenize(query)
    statutes = extract_statutes(query)
    raw = index.score(q_tokens)

    # Kanun + madde tam eşleşmesi (sorguda geçen madde, puanı olmayan parçaları da yakalasın)
    if statutes:
        wanted_nums = {num for _, num in statutes}
        for idx, it in enumerate(index.items):
            if it.article_num and it.article_num in wanted_nums and idx not in raw:
                raw[idx] = (0.0, set())

    is_admin = user.role == "admin"
    allowed_conf = set() if is_admin else _allowed_confidential_ids(db, user)

    scored: list[tuple[float, IndexItem, set[str]]] = []
    for idx, (s, matched) in raw.items():
        it = index.items[idx]
        # Kapsam filtresi
        if it.library_type == "petition" and not include_petitions:
            continue
        if it.library_type == "source" and it.source_category not in cats:
            continue
        if it.library_type == "precedent" and not (include_precedents and ("ictihat" in cats or not cats)):
            continue
        # Gizlilik filtresi
        if it.is_confidential and not is_admin and it.created_by != user.id and it.doc_id not in allowed_conf:
            continue

        bonus = 0.0
        for law, num in statutes:
            if it.article_num == num:
                bonus += 15.0 if (law in it.law_keys) else 5.0
            elif it.kind != "chunk" or it.library_type != "source":
                norm_text = turkish_normalize(it.text[:6000])
                if re.search(rf"\b{law}\b[^.]{{0,25}}\b{num}\b", norm_text) or re.search(rf"\b{num}\.\s*madde", norm_text):
                    bonus += 4.0
        total = s + bonus
        if total <= 0:
            continue
        scored.append((total, it, matched))

    scored.sort(key=lambda x: x[0], reverse=True)

    out: list[dict] = []
    per_doc: dict[str, int] = defaultdict(int)
    for total, it, matched in scored:
        if per_doc[it.doc_id] >= max_per_doc:
            continue
        per_doc[it.doc_id] += 1
        out.append(
            {
                "ref_id": it.key,
                "kind": it.kind,
                "doc_id": it.doc_id,
                "title": it.title,
                "library_type": it.library_type,
                "source_category": it.source_category,
                "law_branch": it.law_branch,
                "location_ref": it.location_ref,
                "excerpt": _best_excerpt(it.text, matched),
                "full_text_head": it.text[:2500],
                "score": round(total, 2),
                "matched_terms": sorted(matched),
                "year": it.year,
                "client_side": it.client_side,
                "article_num": it.article_num,
                "meta": it.meta,
            }
        )
        if len(out) >= top_k:
            break
    return out
