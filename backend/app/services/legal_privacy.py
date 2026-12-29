"""
AtaHukuk Hukuki Sorgu Anonimleştirme & Gizlilik Katmanı (legal_privacy.py)

Dış web araması (Tavily / Serper / resmi portal sorguları) yapılmadan önce
dilekçelerdeki 11 haneli T.C. Kimlik No, e-posta, telefon, IBAN ve XXXX/XXXX E./K.
dosya numarası kalıplarını otomatik maskeler.
"""

import re
from dataclasses import dataclass, field


_TCKN_RE = re.compile(r"\b[1-9]\d{10}\b")
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_CASE_NO_RE = re.compile(
    r"\b(?:19|20)\d{2}\s*/\s*\d{1,7}\s*(?:E\.|K\.|Esas\b|Karar\b|D\.\s*İş\b|Değişik\s*İş\b)",
    flags=re.IGNORECASE,
)
_CASE_PREFIX_RE = re.compile(
    r"\b(?:E\.|K\.|Esas\s*No|Karar\s*No|Dosya\s*No)\s*[:.]?\s*(?:19|20)\d{2}\s*/\s*\d{1,7}\b",
    flags=re.IGNORECASE,
)
_IBAN_RE = re.compile(r"\bTR\d{2}(?:\s?\d{4}){5}\s?\d{2}\b", flags=re.IGNORECASE)
_PHONE_RE = re.compile(r"(?:\+90|0090|0)?\s*\(?\s*[2345]\d{2}\s*\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}\b")


@dataclass
class SanitizeReport:
    sanitized_text: str
    masked_counts: dict[str, int] = field(default_factory=dict)

    @property
    def total_masked(self) -> int:
        return sum(self.masked_counts.values())


def sanitize_legal_query(text: str, extra_names: list[str] | None = None) -> str:
    """
    Metindeki 11 haneli TCKN, e-posta, IBAN, telefon ve XXXX/XXXX E./K. dosya
    numaralarını maskeleyerek dış web aramasına güvenli hale getirir.
    """
    return sanitize_legal_query_with_report(text, extra_names=extra_names).sanitized_text


def sanitize_legal_query_with_report(
    text: str, extra_names: list[str] | None = None
) -> SanitizeReport:
    if not text:
        return SanitizeReport(sanitized_text="")

    counts: dict[str, int] = {}
    out = text

    def _sub(pattern: re.Pattern, repl: str, key: str, s: str) -> str:
        new_s, n = pattern.subn(repl, s)
        if n:
            counts[key] = counts.get(key, 0) + n
        return new_s

    if extra_names:
        for name in sorted({n.strip() for n in extra_names if n and len(n.strip()) >= 3}, key=len, reverse=True):
            out = _sub(re.compile(re.escape(name), flags=re.IGNORECASE), "[TARAF]", "TARAF", out)

    out = _sub(_TCKN_RE, "[TC_KIMLIK]", "TC_KIMLIK", out)
    out = _sub(_EMAIL_RE, "[EPOSTA]", "EPOSTA", out)
    out = _sub(_CASE_PREFIX_RE, "[DOSYA_NO]", "DOSYA_NO", out)
    out = _sub(_CASE_NO_RE, "[DOSYA_NO]", "DOSYA_NO", out)
    out = _sub(_IBAN_RE, "[IBAN]", "IBAN", out)
    out = _sub(_PHONE_RE, "[TELEFON]", "TELEFON", out)

    out = re.sub(r"\s+", " ", out).strip()
    return SanitizeReport(sanitized_text=out, masked_counts=counts)


def build_anonymized_web_queries(
    query: str,
    law_branch: str = "",
    detected_statutes: list[tuple[str, str]] | None = None,
    bozma_keywords: list[str] | None = None,
) -> list[str]:
    """
    Dış arama motorlarına gönderilecek, tüm kişisel verilerden arındırılmış kısa
    hukuki arama sorguları üretir.
    """
    clean = sanitize_legal_query(query)
    # Maske belirteçlerini arama kelimelerinden çıkar
    clean_no_tags = re.sub(r"\[(?:TC_KIMLIK|EPOSTA|DOSYA_NO|IBAN|TELEFON|TARAF)\]", " ", clean)
    words = [w for w in re.findall(r"[A-Za-zÇĞİÖŞÜçğıöşü0-9]{3,}", clean_no_tags) if not w.isdigit()]
    core = " ".join(words[:7])

    queries: list[str] = []
    if detected_statutes:
        stat_str = " ".join(f"{law.upper()} {num}" for law, num in detected_statutes[:2])
        queries.append(f"Yargıtay {stat_str} {' '.join(words[:4])} bozma kararı".strip())
    if bozma_keywords:
        queries.append(f"Yargıtay {' '.join(bozma_keywords[:3])} bozma sebebi içtihat".strip())
    if core:
        prefix = f"{law_branch} " if law_branch and law_branch != "Genel" else ""
        queries.append(f"{prefix}Yargıtay emsal karar {core}".strip())

    # Benzersiz ve en fazla 3 sorgu
    seen: set[str] = set()
    final: list[str] = []
    for q in queries:
        qn = re.sub(r"\s+", " ", q).strip()
        if qn and qn.lower() not in seen:
            seen.add(qn.lower())
            final.append(qn[:160])
    return final[:3]
