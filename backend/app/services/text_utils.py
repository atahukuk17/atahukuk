import re

_TR_LOWER_MAP = str.maketrans({
    "İ": "i",
    "I": "ı",
    "Ş": "ş",
    "Ğ": "ğ",
    "Ü": "ü",
    "Ö": "ö",
    "Ç": "ç",
})

_TR_FOLD_MAP = str.maketrans({
    "İ": "i",
    "I": "i",
    "ı": "i",
    "Ş": "s",
    "ş": "s",
    "Ğ": "g",
    "ğ": "g",
    "Ü": "u",
    "ü": "u",
    "Ö": "o",
    "ö": "o",
    "Ç": "c",
    "ç": "c",
})


def turkish_lower(text: str) -> str:
    if not text:
        return ""
    return text.translate(_TR_LOWER_MAP).lower()


def turkish_normalize(text: str) -> str:
    """Türkçe karakterleri (İ/ı/Ş/Ğ/Ü/Ö/Ç) arama için tutarlı biçimde normalize eder."""
    if not text:
        return ""
    folded = text.translate(_TR_FOLD_MAP).lower()
    return re.sub(r"\s+", " ", folded).strip()


def extract_snippet(text: str, query: str, radius: int = 160) -> str:
    if not text:
        return ""
    clean_text = re.sub(r"\s+", " ", text).strip()
    if not query or not query.strip():
        return clean_text[: radius * 2] + ("..." if len(clean_text) > radius * 2 else "")

    norm_text = turkish_normalize(clean_text)
    terms = [t for t in re.split(r"[\s\"']+", turkish_normalize(query)) if len(t) >= 2]
    if not terms:
        return clean_text[: radius * 2] + ("..." if len(clean_text) > radius * 2 else "")

    pos = -1
    for term in terms:
        idx = norm_text.find(term)
        if idx != -1:
            pos = idx
            break

    if pos == -1:
        return clean_text[: radius * 2] + ("..." if len(clean_text) > radius * 2 else "")

    start = max(0, pos - radius)
    end = min(len(clean_text), pos + radius)
    prefix = "..." if start > 0 else ""
    suffix = "..." if end < len(clean_text) else ""
    return f"{prefix}{clean_text[start:end].strip()}{suffix}"


_LAW_BRANCH_KEYWORDS: list[tuple[str, list[str]]] = [
    ("Ceza Hukuku", ["agir ceza", "asliye ceza", "cumhuriyet bassavciligi", "tck", "cmk", "sanik", "musteki", "supheli", "kovusturma", "sorusturma", "iddianame", "tutukluluk"]),
    ("İş Hukuku", ["is mahkemesi", "kidem tazminati", "ihbar tazminati", "ise iade", "fazla mesai", "is kanunu", "4857", "iscilik alacak"]),
    ("Aile Hukuku", ["aile mahkemesi", "bosanma", "velayet", "nafaka", "mal rejimi", "tmk", "ziynet"]),
    ("Ticaret Hukuku", ["asliye ticaret", "ttk", "bono", "cek", "konkordato", "iflas", "anonim sirket", "limited sirket", "ticari alacak"]),
    ("İcra ve İflas Hukuku", ["icra hukuk", "icra dairesi", "iik", "itirazin iptali", "menfi tespit", "haciz", "odeme emri", "kambiyo"]),
    ("İdare Hukuku", ["idare mahkemesi", "danistay", "iyuk", "yurutmenin durdurulmasi", "iptal davasi", "tam yargi"]),
    ("Tüketici Hukuku", ["tuketici mahkemesi", "tkhk", "ayipli mal", "ayipli hizmet", "tuketici hakem"]),
    ("Gayrimenkul / Kira Hukuku", ["tahliye", "kira tespit", "tapu iptal", "ecrimisil", "kat mulkiyeti", "ortakligin giderilmesi", "sulh hukuk"]),
    ("Miras Hukuku", ["tenkis", "muris muvazaasi", "veraset", "vasiyetname", "mirasin reddi", "tereke"]),
    ("Borçlar / Tazminat Hukuku", ["tbk", "haksiz fiil", "maddi ve manevi tazminat", "trafik kazasi", "destekten yoksun"]),
]

_SUBTYPE_KEYWORDS: list[tuple[str, list[str]]] = [
    ("İstinaf Dilekçesi", ["istinaf", "bolge adliye mahkemesi", "bam"]),
    ("Temyiz Dilekçesi", ["temyiz", "yargitay ilgili", "bozma talebi"]),
    ("Cevap Dilekçesi", ["cevap dilekcesi", "davaya cevap", "cevaplarimiz", "esasa iliskin cevap"]),
    ("İtiraz Dilekçesi", ["itiraz dilekcesi", "tutukluluga itiraz", "kyok itiraz", "odeme emrine itiraz", "itirazimiz"]),
    ("Şikayet / Suç Duyurusu", ["suc duyurusu", "sikayet dilekcesi", "cumhuriyet bassavciligina"]),
    ("Savunma / Esas Hakkında Beyan", ["esas hakkinda savunma", "savunma dilekcesi", "mutalaaya karsi"]),
    ("İhtiyati Tedbir / Haciz", ["ihtiyati tedbir", "ihtiyati haciz"]),
    ("Beyan Dilekçesi", ["beyan dilekcesi", "bilirkisi raporuna beyan", "beyanlarimiz"]),
    ("Dava Dilekçesi", ["dava dilekcesi", "davaci", "davanin kabulu"]),
]


def auto_extract_metadata(title: str, text: str) -> dict[str, str]:
    sample = turkish_normalize(f"{title}\n{text[:4000]}")

    law_branch = "Genel"
    best_score = 0
    for branch, kws in _LAW_BRANCH_KEYWORDS:
        score = sum(1 for kw in kws if kw in sample)
        if score > best_score:
            best_score = score
            law_branch = branch

    doc_subtype = "Dilekçe"
    for subtype, kws in _SUBTYPE_KEYWORDS:
        if any(kw in sample for kw in kws):
            doc_subtype = subtype
            break

    court_name = ""
    head_lines = [ln.strip() for ln in text[:1500].splitlines() if ln.strip()]
    for ln in head_lines[:10]:
        up = ln.upper()
        if any(k in up for k in ["MAHKEMESİ", "BAŞSAVCILIĞI", "DAİRESİ", "İCRA MÜDÜRLÜĞÜ", "BÖLGE ADLİYE", "DANIŞTAY", "YARGITAY"]):
            court_name = ln[:175]
            break

    case_number = ""
    m_case = re.search(
        r"(?:ESAS\s*NO\s*[:.]?\s*|E\.\s*[:.]?\s*|DOSYA\s*NO\s*[:.]?\s*)?(20\d{2}\s*/\s*\d{1,7}(?:\s*[EK]\.?)?)",
        text[:2500],
        flags=re.IGNORECASE,
    )
    if m_case:
        case_number = re.sub(r"\s+", " ", m_case.group(1)).strip()

    summary_clean = re.sub(r"\s+", " ", text).strip()
    summary = summary_clean[:280] + ("..." if len(summary_clean) > 280 else "")

    return {
        "law_branch": law_branch,
        "doc_subtype": doc_subtype,
        "court_name": court_name,
        "case_number": case_number,
        "summary": summary,
    }
