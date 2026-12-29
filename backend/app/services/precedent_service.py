import re
from app.services.text_utils import auto_extract_metadata, turkish_normalize


def extract_precedent_metadata(raw_text: str) -> dict[str, str]:
    """
    Yargıtay Karar Arama, UYAP Emsal, Danıştay veya AYM karar metninden
    mahkeme türünü, daireyi, Esas No, Karar No ve Karar Tarihini otomatik çıkarır.
    """
    head = (raw_text or "")[:2500]
    upper_head = head.upper()

    court_type = "Yargıtay"
    if "ANAYASA MAHKEMESİ" in upper_head or "ANAYASA MAHKEMESI" in upper_head:
        court_type = "Anayasa Mahkemesi"
    elif "DANIŞTAY" in upper_head or "DANISTAY" in upper_head:
        court_type = "Danıştay"
    elif "BÖLGE ADLİYE" in upper_head or "BOLGE ADLIYE" in upper_head or "BÖLGE İDARE" in upper_head:
        court_type = "UYAP Emsal / BAM"
    elif "YARGITAY" not in upper_head and any(k in upper_head for k in ("ASLİYE", "AĞIR CEZA", "İŞ MAHKEMESİ", "AİLE MAHKEMESİ", "SULH")):
        court_type = "İlk Derece"

    chamber = ""
    m_ch = re.search(
        r"((?:\d{1,2}\.\s*(?:Hukuk|Ceza|İdari\s*Dava)\s*Dairesi)|(?:Hukuk\s*Genel\s*Kurulu)|(?:Ceza\s*Genel\s*Kurulu)|(?:İçtihadı\s*Birleştirme[^,\n]*)|(?:İdari\s*Dava\s*Daireleri\s*Kurulu)|(?:\d{1,2}\.\s*Daire))",
        head,
        flags=re.IGNORECASE,
    )
    if m_ch:
        chamber = re.sub(r"\s+", " ", m_ch.group(1)).strip()

    esas_no = ""
    m_e = re.search(
        r"(?:Esas\s*(?:No|Numarası)?\s*[:.]?\s*|E\.\s*[:.]?\s*)((?:19|20)\d{2}\s*/\s*\d{1,7})",
        head,
        flags=re.IGNORECASE,
    )
    if m_e:
        esas_no = re.sub(r"\s+", "", m_e.group(1))
    else:
        m_e2 = re.search(r"((?:19|20)\d{2}\s*/\s*\d{1,7})\s*E\.?", head, flags=re.IGNORECASE)
        if m_e2:
            esas_no = re.sub(r"\s+", "", m_e2.group(1))

    karar_no = ""
    m_k = re.search(
        r"(?:Karar\s*(?:No|Numarası)?\s*[:.]?\s*|K\.\s*[:.]?\s*)((?:19|20)\d{2}\s*/\s*\d{1,7})",
        head,
        flags=re.IGNORECASE,
    )
    if m_k:
        karar_no = re.sub(r"\s+", "", m_k.group(1))
    else:
        m_k2 = re.search(r"((?:19|20)\d{2}\s*/\s*\d{1,7})\s*K\.?", head, flags=re.IGNORECASE)
        if m_k2:
            karar_no = re.sub(r"\s+", "", m_k2.group(1))

    karar_tarihi = ""
    m_dt = re.search(
        r"(?:Karar\s*Tarihi\s*[:.]?\s*|Tarih\s*[:.]?\s*|T\.\s*[:.]?\s*)?(\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2})",
        head,
        flags=re.IGNORECASE,
    )
    if m_dt:
        karar_tarihi = m_dt.group(1).replace("-", ".").replace("/", ".")

    auto = auto_extract_metadata(chamber, raw_text)
    first_meaningful = ""
    for ln in (raw_text or "").splitlines():
        s = ln.strip()
        if len(s) >= 25:
            first_meaningful = s[:260]
            break

    return {
        "court_type": court_type,
        "chamber": chamber,
        "esas_no": esas_no,
        "karar_no": karar_no,
        "karar_tarihi": karar_tarihi,
        "law_branch": auto["law_branch"],
        "subject_summary": first_meaningful or auto["summary"],
    }


def generate_portal_queries(case_summary: str, law_branch: str = "", client_role: str = "") -> list[dict[str, str]]:
    """
    Olay özetinden Yargıtay Karar Arama, UYAP Emsal, Danıştay ve AYM portalları için
    yüksek isabetli arama sorguları ve doğrudan portal linkleri üretir.
    """
    norm = turkish_normalize(case_summary)
    stopwords = {
        "ve", "veya", "ile", "icin", "olan", "bir", "bu", "su", "da", "de", "daha", "cok",
        "her", "kadar", "gore", "uzere", "olarak", "hakkinda", "dava", "davasi", "karar",
        "muvekkil", "mahkeme", "mahkemesi", "talep", "edildi", "edilen", "olay", "karsi",
        "sanik", "davaci", "davali", "musteki", "istiyoruz", "bul", "emsal",
    }
    tokens = [t for t in re.findall(r"[a-z0-9çğıöşü]+", case_summary.lower()) if len(t) >= 3 and turkish_normalize(t) not in stopwords]
    seen: set[str] = set()
    keywords: list[str] = []
    for tok in tokens:
        nt = turkish_normalize(tok)
        if nt not in seen:
            seen.add(nt)
            keywords.append(tok)

    # Kanun maddesi kalıplarını yakala (ör. "TCK 86", "CMK 100", "HMK 389", "TBK 49")
    statutes = re.findall(r"\b(?:TCK|CMK|HMK|TBK|TMK|İİK|IIK|TTK|İYUK|IYUK|4857|6100|5237|5271)\s*(?:m\.?|md\.?|madde)?\s*\d+\b", case_summary, flags=re.IGNORECASE)

    core_3 = " ".join(keywords[:4]) or case_summary[:60].strip()
    exact_combo = " ".join(f'"{k}"' for k in keywords[:3]) if len(keywords) >= 2 else core_3
    statute_query = " ".join(statutes[:2] + keywords[:3]) if statutes else f"{law_branch} {core_3}".strip()

    queries = [
        {
            "portal": "Yargıtay Karar Arama",
            "url": "https://karararama.yargitay.gov.tr/",
            "query": exact_combo,
            "tip": "Detaylı Arama > Aranacak Kelime kutusuna yapıştırın; ilgili Hukuk/Ceza Dairesini seçerek daraltın.",
        },
        {
            "portal": "UYAP Emsal Karar (BAM & İlk Derece)",
            "url": "https://emsal.uyap.gov.tr/",
            "query": core_3,
            "tip": "Bölge Adliye Mahkemesi (BAM) ve güncel ilk derece emsalleri için doğrudan arayın.",
        },
        {
            "portal": "Kanun Maddesi Odaklı Sorgu",
            "url": "https://karararama.yargitay.gov.tr/",
            "query": statute_query,
            "tip": "Doğrudan ilgili kanun maddesini ve temel hukuki kavramı birlikte içeren kararları getirir.",
        },
        {
            "portal": "Danıştay Karar Arama",
            "url": "https://karararama.danistay.gov.tr/",
            "query": core_3,
            "tip": "İdari yargı, iptal ve tam yargı davaları için kullanın.",
        },
        {
            "portal": "Anayasa Mahkemesi (AYM Bireysel Başvuru)",
            "url": "https://kararlarbilgibankasi.anayasa.gov.tr/",
            "query": core_3,
            "tip": "Adil yargılanma, mülkiyet hakkı ve kişi özgürlüğü ihlali emsalleri için kullanın.",
        },
    ]
    return queries
