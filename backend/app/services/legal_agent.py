"""
AtaHukuk LangGraph Akıl Yürüten Hukuk Asistanı (legal_agent.py)

Graf Akışı:
  analyze_case -> retrieve_local -> search_web_legal -> reason_and_filter -> draft_petition -> verify_citations -> END

Özellikler:
- Mahkeme kararındaki usul/esas hatalarını (Ceza, Aile/Boşanma, İş, Ticaret, Usul, Nafaka, Ziynet,
  Velayet, Vekalet Ücreti, Kanun Yazım Hatası) ve Yargıtay bozma sebeplerini otomatik tarar.
- Yerel arşiv (dilekçeler, kanunlar, doktrin, doğrulanmış emsaller) + opsiyonel Qdrant Cloud hibrit araması yapar.
- Dış web araması (Tavily / Serper / ücretsiz canlı DuckDuckGo hukuk araması) öncesi
  legal_privacy.sanitize_legal_query ile TC/isim/e-posta/dosya no gizler ve erişilen kararları olayla karşılaştırır.
- Kaynakta olmayan Esas/Karar numarası uydurulmasını engelleyen doğrulama adımı (verify_citations) çalıştırır.
- Ekstra hiçbir düzenleme gerektirmeyen, açık-net resmi Türk hukuk dilinde ve müvekkil lehine
  kurgulanmış "Altın Standart Pro Köprü Paketi" üretir.
"""

import html as html_lib
import re
from typing import Any, TypedDict
from urllib.parse import parse_qs, unquote, urlparse

import httpx
from langgraph.graph import END, StateGraph
from sqlalchemy.orm import Session

from app.config import GEMINI_API_KEY, OPENAI_API_KEY, SERPER_API_KEY, TAVILY_API_KEY
from app.models import User
from app.services.legal_privacy import build_anonymized_web_queries, sanitize_legal_query_with_report
from app.services.legal_search import extract_statutes, hybrid_search
from app.services.text_utils import turkish_normalize
from app.services.vector_store import is_qdrant_configured, search_qdrant


# --- Türk Yargılama Hukuku Bozma Sebebi & Mahkeme Hata Kural Tabanı ---
BOZMA_RULES: list[dict[str, Any]] = [
    {
        "id": "cmk_216_son_soz",
        "title": "Sanığa Son Söz Verilmemesi (Mutlak Bozma Sebebi)",
        "statute": "CMK m. 216/3 & CMK m. 289/1-h",
        "severity": "yuksek",
        "branch": "Ceza Hukuku",
        "triggers": ["son soz", "son sozu sorulma", "son soz hakki", "hukumden once soz"],
        "reason": "CMK m. 216/3 gereğince hüküm verilmeden önce hazır bulunan sanığa son söz verilmesi zorunludur; aksi halde savunma hakkı kısıtlanmış sayılır ve mutlak bozma sebebidir.",
        "web_kw": "Yargıtay CMK 216 son söz verilmemesi bozma kararı",
    },
    {
        "id": "gerekcesiz_karar",
        "title": "Gerekçesiz veya Yetersiz / Çelişkili Gerekçeli Karar",
        "statute": "Anayasa m. 141/3, HMK m. 297, CMK m. 230 & m. 289/1-g",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["gerekcesiz", "neden reddedildigi", "soyut ifade", "tartisilmadan", "degerlendirilmeden", "celiskili gerekce"],
        "reason": "Kararda iddia ve savunmaların dayandığı delillerin neden kabul veya reddedildiği somut biçimde tartışılmalıdır; soyut, eksik veya hükümle çelişen gerekçe bozma/kaldırma sebebidir.",
        "web_kw": "Yargıtay HMK 297 CMK 230 gerekçesiz karar bozma",
    },
    {
        "id": "hukuka_aykiri_delil",
        "title": "Hukuka Aykırı Elde Edilen Delilin Hükme Esas Alınması",
        "statute": "Anayasa m. 38/6, CMK m. 206/2-a & m. 217/2, HMK m. 189/2",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["hukuka aykiri delil", "arama karari olmadan", "hakim karari olmadan", "yasak delil", "izinsiz kayit", "usulsuz arama"],
        "reason": "Kanuna aykırı olarak elde edilen bulgular delil olarak kabul edilemez ve hükme esas alınamaz; bu delile dayanılarak kurulan hüküm kesin bozma sebebidir.",
        "web_kw": "Yargıtay hukuka aykırı delil CMK 217 HMK 189 bozma",
    },
    {
        "id": "eksik_inceleme_bilirkisi",
        "title": "Eksik İnceleme / Çelişkili Bilirkişi veya Uzman Raporuyla Hüküm Kurulması",
        "statute": "HMK m. 266-282, CMK m. 63-67",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["bilirkisi", "eksik inceleme", "celiskili rapor", "ek rapor", "itirazimiz karsilanma", "kesif yapilma"],
        "reason": "Raporlar arasındaki çelişki giderilmeden veya taraf itirazlarını karşılayan ek/yeni kurul raporu alınmadan eksik incelemeyle hüküm kurulması yerleşik Yargıtay bozma sebebidir.",
        "web_kw": "Yargıtay eksik inceleme bilirkişi raporu çelişki bozma",
    },
    {
        "id": "hukuki_dinlenilme",
        "title": "Hukuki Dinlenilme Hakkı ve Savunma Hakkının Kısıtlanması",
        "statute": "Anayasa m. 36, HMK m. 27, CMK m. 147 & m. 289/1-h",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["dinlenilme hakki", "tanik dinlenmedi", "tanigimiz dinlen", "savunma hakki", "teblig edilmeden", "usulsuz tebligat", "taraf teskili"],
        "reason": "Tarafların açıklama ve ispat hakkı tanınmadan, usulüne uygun tebligat yapılmadan veya kritik tanık/delil toplanmadan karar verilmesi bozma sebebidir.",
        "web_kw": "Yargıtay HMK 27 hukuki dinlenilme hakkı ihlali bozma",
    },
    {
        "id": "zamanasimi_hak_dusurucu",
        "title": "Zamanaşımı veya Hak Düşürücü Sürenin Gözetilmesi Hatası",
        "statute": "TCK m. 66-67, TBK m. 146, HMK m. 114",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["zamanasimi", "hak dusurucu", "suresinde degil", "dava zamanasimi", "sure asimi"],
        "reason": "Dava zamanaşımı ve hak düşürücü süre kamu düzenine ilişkin hallerde re'sen gözetilir; hatalı süre hesabı veya zamanaşımının dolmasına rağmen hüküm kurulması bozma sebebidir.",
        "web_kw": "Yargıtay zamanaşımı hak düşürücü süre bozma",
    },
    {
        "id": "gorev_yetki_hatasi",
        "title": "Görev veya Kesin Yetki Kuralına Aykırılık",
        "statute": "HMK m. 1, m. 114/1-c, CMK m. 4-5, CMK m. 289/1-e",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["gorevsiz", "gorevli mahkeme", "kesin yetki", "yetkisiz", "is mahkemesi gorevli", "ticaret mahkemesi gorevli", "agir ceza gorevli"],
        "reason": "Görev ve kesin yetki dava şartı olup yargılamanın her aşamasında re'sen incelenir; görevsiz mahkemece esas hakkında karar verilmesi mutlak bozma sebebidir.",
        "web_kw": "Yargıtay görevsiz mahkeme dava şartı bozma",
    },
    {
        "id": "taleple_baglilik",
        "title": "Taleple Bağlılık İlkesinin İhlali (Talepten Fazla veya Farklı Hüküm)",
        "statute": "HMK m. 26",
        "severity": "orta",
        "branch": "Hukuk",
        "triggers": ["talepten fazla", "taleple baglilik", "talep edilmeyen", "fazlaya hukmed", "islah olmadan"],
        "reason": "Hakim tarafların talep sonuçlarıyla bağlıdır; ondan fazlasına veya başka bir şeye karar veremez (HMK m. 26).",
        "web_kw": "Yargıtay HMK 26 taleple bağlılık ilkesi bozma",
    },
    # --- AİLE / BOŞANMA / VELAYET / NAFAKA / ZİYNET KURALLARI ---
    {
        "id": "bosanma_kusur_tazminat",
        "title": "Boşanmada Hatalı Kusur Dağılımı & Maddi-Manevi Tazminat Reddi",
        "statute": "TMK m. 166/1-2, TMK m. 174/1-2, HMK m. 297",
        "severity": "yuksek",
        "branch": "Aile Hukuku",
        "triggers": ["esit kusur", "maddi ve manevi tazminat", "ekonomik siddet", "feragat tarihinden onceki", "evlilik birliginin temelinden sarsil"],
        "reason": "Ekonomik şiddet, sosyal izolasyon/kısıtlama, tehdit veya hakaret gibi vakıaların kusur ağırlıkları somut delillere ve kronolojiye (feragat sonrası olaylar) göre doğru dengelenmelidir; ağır kusurlu eş yerine eşit kusur kabul edilerek TMK m. 174 tazminat taleplerinin reddi Yargıtay 2. HD'nin yerleşik bozma sebebidir.",
        "web_kw": "Yargıtay 2. Hukuk Dairesi boşanma eşit kusur ekonomik şiddet tazminat bozma",
    },
    {
        "id": "velayet_sir_celiskisi",
        "title": "Velayet Değerlendirmesi, Çelişkili SİR Raporları ve Çocuğun Üstün Yararı",
        "statute": "TMK m. 182, TMK m. 336, BM Çocuk Hakları Sözleşmesi m. 3 & m. 12",
        "severity": "yuksek",
        "branch": "Aile Hukuku",
        "triggers": ["sosyal inceleme raporu", "sir raporu", "velayet", "kisisel iliski", "sahsi munasebet", "anne bakim"],
        "reason": "Farklı tarihlerde düzenlenen Sosyal İnceleme Raporları (SİR) arasında velayet yönünden çelişki bulunması (ör. geçici velayetin anneye önerilip sonradan babaya verilmesi), küçük yaştaki çocuğun anne bakım ve şefkatine muhtaçlığı ile mevcut düzeninin bozulmasının yaratacağı travma yeterince tartışılmadan velayet kararı kurulması bozma sebebidir.",
        "web_kw": "Yargıtay 2. Hukuk Dairesi velayet sosyal inceleme raporu çelişki küçük yaş anne bakım",
    },
    {
        "id": "yoksulluk_istirak_nafaka",
        "title": "Yoksulluk Nafakasının Reddi (Asgari Ücret / Yeni İş) ve İştirak Nafakası Hatası",
        "statute": "TMK m. 169, TMK m. 175, TMK m. 327",
        "severity": "yuksek",
        "branch": "Aile Hukuku",
        "triggers": ["yoksulluk nafakasi", "istirak nafakasi", "tedbir nafakasi", "sosyal ve ekonomik durum"],
        "reason": "Yargıtay Hukuk Genel Kurulu ve 2. HD'nin yerleşik içtihatlarına göre asgari ücret düzeyinde veya geçici/düşük gelirli bir işte çalışmak tek başına yoksulluğu ortadan kaldırmaz; tarafların güncel gelir/gider ve yaşam standartları ayrıntılı araştırılmadan TMK m. 175 yoksulluk nafakasının reddi veya ölçüsüz iştirak nafakası kurulması bozma sebebidir.",
        "web_kw": "Yargıtay 2. Hukuk Dairesi asgari ücret yoksulluk nafakası TMK 175 bozma",
    },
    {
        "id": "ziynet_ispat_karine",
        "title": "Ziynet Alacağı İspat Yükü, Karinenin Çürütülmesi ve Güncel 2. HD İçtihadı",
        "statute": "TMK m. 6, TMK m. 220, Yargıtay 2. HD 04.04.2024 (2023/5704 E., 2024/2402 K.)",
        "severity": "yuksek",
        "branch": "Aile Hukuku",
        "triggers": ["ziynet", "dugun takilari", "altin", "kuyumcu bilirkisi", "hayatin olagan akisi"],
        "reason": "Ziynet eşyalarının kadının üzerinde olduğu karinesi mutlak değildir; ani/hışımla terk, psikolojik/fiziksel baskı veya yanına eşya alamadan ayrılma tanık beyanlarıyla destekleniyorsa karinenin aksi ispatlanmış sayılır. Ayrıca 04.04.2024 tarihli yeni içtihat doğrultusunda kadına özgü ziynetlerin aidiyeti ve harç/vekalet ücreti hesabı denetlenmelidir.",
        "web_kw": "Yargıtay 2. Hukuk Dairesi ziynet eşyası evden ani ayrılma ispat yükü 2024",
    },
    {
        "id": "vekalet_harc_maddi_hata",
        "title": "Vekalet Ücreti (AAÜT), Harç Hesabı ve Hükümde Kanun Maddesi Yazım Hatası",
        "statute": "HMK m. 297/2, HMK m. 323-333, AAÜT, 492 s. Harçlar Kanunu",
        "severity": "orta",
        "branch": "Genel",
        "triggers": ["vekalet ucreti", "aaut", "karar ve ilam harci", "yargilama gideri", "tmy", "hmy"],
        "reason": "Asıl dava, karşı dava ve bağımsız alacak davalarında (ör. ziynet) nispi/maktu vekalet ücreti ve yargılama giderlerinin mükerrer veya hatalı paylaşımı ile hüküm fıkrasında hatalı kanun kısaltması/maddesi (TMY/HMY gibi) yazılması istinaf/bozma ve düzeltme sebebidir.",
        "web_kw": "Yargıtay boşanma karşı dava ziynet vekalet ücreti harç bozma",
    },
    # --- CEZA & İŞ KURALLARI ---
    {
        "id": "tck_bireysellestirme",
        "title": "Ceza Bireyselleştirme, TCK m. 62 / HAGB / Lehe Kanun Değerlendirme Eksikliği",
        "statute": "TCK m. 7/2, m. 50, m. 51, m. 61, m. 62, CMK m. 231",
        "severity": "orta",
        "branch": "Ceza Hukuku",
        "triggers": ["takdiri indirim", "tck 62", "hagb", "hukmun aciklanmasinin geri", "erteleme", "lehe kanun", "alt sinirdan uzaklas", "temel ceza"],
        "reason": "Alt sınırdan uzaklaşılırken veya TCK m. 62 / erteleme / HAGB uygulanmazken dosya kapsamına uygun somut ve yasal gerekçe gösterilmemesi bozma sebebidir.",
        "web_kw": "Yargıtay TCK 62 takdiri indirim alt sınırdan uzaklaşma bozma",
    },
    {
        "id": "mesru_mudafaa_haksiz_tahrik",
        "title": "Meşru Müdafaa / Haksız Tahrik İndiriminin Değerlendirilmemesi",
        "statute": "TCK m. 25, m. 27/2, m. 29",
        "severity": "yuksek",
        "branch": "Ceza Hukuku",
        "triggers": ["mesru mudafaa", "haksiz tahrik", "tck 25", "tck 29", "ilk haksiz hareket", "sinirin asilmasi"],
        "reason": "İlk haksız hareketin kimden kaynaklandığı araştırılmadan veya TCK m. 25 / m. 29 şartları tartışılmadan mahkumiyet kurulması Yargıtay Ceza Dairelerince bozma sebebi sayılır.",
        "web_kw": "Yargıtay TCK 25 meşru müdafaa TCK 29 haksız tahrik bozma",
    },
    {
        "id": "is_hukuku_fesih_hesap",
        "title": "İş Hukukunda Feshin Son Çare İlkesi / Kıdem-Fazla Mesai Hesap Hatası",
        "statute": "4857 sayılı İş Kanunu m. 18-25, m. 41",
        "severity": "orta",
        "branch": "İş Hukuku",
        "triggers": ["ise iade", "gecersiz fesih", "kidem tazminati", "fazla mesai", "hakkaniyet indirimi", "son care", "savunma alinmadan fesih"],
        "reason": "İşçinin savunması alınmadan yapılan fesih (İş K. m. 19), feshin son çare olması ilkesinin gözetilmemesi veya fazla mesai hesabında hakkaniyet indiriminin tartışılmaması bozma sebebidir.",
        "web_kw": "Yargıtay 9. Hukuk Dairesi 4857 geçersiz fesih fazla mesai bozma",
    },
]


class LegalState(TypedDict, total=False):
    query: str
    case_facts: str
    law_branch: str
    client_role: str
    goal: str  # "bozma_analizi" | "istinaf_dilekcesi" | "temyiz_dilekcesi" | "dilekce_taslagi" | "karsi_analiz"
    use_web_search: bool
    include_petitions: bool
    source_categories: list[str]
    extra_mask_names: list[str]

    # Çalışma zamanı çıktıları
    sanitized_query: str
    privacy_masked_counts: dict[str, int]
    detected_statutes: list[list[str]]
    bozma_warnings: list[dict[str, Any]]
    local_docs: list[dict[str, Any]]
    web_queries: list[str]
    web_findings: list[dict[str, Any]]
    selected_refs: list[dict[str, Any]]
    filtered_out_refs: list[dict[str, Any]]
    reasoning_notes: str
    draft_petition: str
    pro_bridge_prompt: str
    citation_audit: dict[str, Any]
    step_log: list[str]


_CASE_NUM_EXTRACT_RE = re.compile(r"\b(?:19|20)\d{2}\s*/\s*\d{1,7}\b")


def _detect_bozma_warnings(text: str) -> list[dict[str, Any]]:
    norm = turkish_normalize(text)
    warnings: list[dict[str, Any]] = []
    for rule in BOZMA_RULES:
        matched_triggers = [t for t in rule["triggers"] if t in norm]
        if matched_triggers:
            warnings.append(
                {
                    "id": rule["id"],
                    "title": rule["title"],
                    "statute": rule["statute"],
                    "severity": rule["severity"],
                    "branch": rule["branch"],
                    "matched_signals": matched_triggers,
                    "reason": rule["reason"],
                    "web_kw": rule["web_kw"],
                }
            )
    return warnings


def _extract_ddg_real_url(href: str) -> str:
    if not href:
        return ""
    if href.startswith("//"):
        href = "https:" + href
    try:
        parsed = urlparse(href)
        qs = parse_qs(parsed.query)
        if "uddg" in qs and qs["uddg"]:
            return unquote(qs["uddg"][0])
    except Exception:
        pass
    return href


def _strip_html(raw: str) -> str:
    text = re.sub(r"<[^>]+>", " ", raw or "")
    text = html_lib.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


async def _search_duckduckgo_legal(queries: list[str]) -> list[dict[str, Any]]:
    """
    API anahtarı gerektirmeden DuckDuckGo HTML üzerinden yalnızca ANONİMLEŞTİRİLMİŞ
    hukuki anahtar kelimelerle canlı Yargıtay/BAM/mevzuat araması yapar.
    """
    results: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.5",
    }

    try:
        async with httpx.AsyncClient(timeout=14.0, follow_redirects=True, headers=headers) as client:
            for q in queries[:3]:
                q_legal = q if ("yargıtay" in q.lower() or "yargitay" in q.lower() or "karar" in q.lower()) else f"{q} Yargıtay kararı"
                resp = await client.post(
                    "https://html.duckduckgo.com/html/",
                    data={"q": q_legal, "kl": "tr-tr"},
                )
                if resp.status_code != 200:
                    continue
                body = resp.text
                # Her sonuç bloğunu ayrıştır
                blocks = re.findall(
                    r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>.*?(?:<a[^>]+class="result__snippet"[^>]*>(.*?)</a>|<div[^>]+class="result__snippet"[^>]*>(.*?)</div>)',
                    body,
                    flags=re.IGNORECASE | re.DOTALL,
                )
                for href, raw_title, snip1, snip2 in blocks[:4]:
                    real_url = _extract_ddg_real_url(href)
                    if not real_url or real_url in seen_urls:
                        continue
                    seen_urls.add(real_url)
                    title = _strip_html(raw_title)
                    snippet = _strip_html(snip1 or snip2)
                    if not title:
                        continue
                    results.append(
                        {
                            "source": "Canlı Hukuk Web Araması (Anonim)",
                            "title": title[:220],
                            "url": real_url,
                            "snippet": snippet[:500],
                            "query_used": q_legal,
                            "is_live": True,
                        }
                    )
                    if len(results) >= 8:
                        return results
    except Exception:
        pass

    return results


def _enrich_web_comparisons(
    findings: list[dict[str, Any]],
    case_facts: str,
    detected_statutes: list[list[str]],
    bozma_warnings: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Canlı web sonuçlarındaki karar numaralarını ayıklar ve eldeki olayla
    kavram/madde bazlı karşılaştırma puanı ve açıklaması üretir.
    """
    case_norm = turkish_normalize(case_facts[:12000])
    key_terms = set(
        t for t in re.findall(r"[a-z0-9]{4,}", case_norm)
        if t not in {"olan", "olarak", "dava", "davaci", "davali", "mahkeme", "karar", "taraflar", "karsi", "yargilama"}
    )
    statute_strs = [f"{law.lower()} {num}" for law, num in detected_statutes]
    bozma_titles = [w["title"] for w in bozma_warnings]

    enriched: list[dict[str, Any]] = []
    for item in findings:
        it = dict(item)
        blob = f"{it.get('title', '')} {it.get('snippet', '')}"
        blob_norm = turkish_normalize(blob)

        found_nums = sorted({re.sub(r"\s+", "", m.group(0)) for m in _CASE_NUM_EXTRACT_RE.finditer(blob)})
        matched_statutes = [s.upper() for s in statute_strs if s in blob_norm]
        matched_terms = [t for t in key_terms if t in blob_norm][:6]

        score = len(matched_terms) * 1.2 + len(matched_statutes) * 3.0 + (2.0 if found_nums else 0.0)
        if "yargitay" in blob_norm or "bozma" in blob_norm or "emsal" in blob_norm:
            score += 1.5

        it["extracted_case_numbers"] = found_nums
        it["matched_statutes"] = matched_statutes
        it["matched_concepts"] = matched_terms
        it["relevance_score"] = round(score, 1)

        if it.get("is_live"):
            notes: list[str] = []
            if found_nums:
                notes.append(f"Erişilen karar no: {', '.join(found_nums[:3])}")
            if matched_statutes:
                notes.append(f"Ortak kanun: {', '.join(matched_statutes[:3])}")
            if matched_terms:
                notes.append(f"Olayla örtüşen kavramlar: {', '.join(matched_terms[:4])}")
            if not notes and bozma_titles:
                notes.append(f"İlgili inceleme başlığı: {bozma_titles[0]}")
            it["comparison_note"] = " | ".join(notes) if notes else "Konuyla ilgili genel hukuki/içtihat kaynağı."
        else:
            it["comparison_note"] = "Doğrudan resmi portalda teyit etmek için anonimleştirilmiş arama sorgusu."

        enriched.append(it)

    enriched.sort(key=lambda x: (1 if x.get("is_live") else 0, x.get("relevance_score", 0.0)), reverse=True)
    return enriched


async def _run_external_web_search(queries: list[str]) -> list[dict[str, Any]]:
    """
    1) TAVILY_API_KEY veya SERPER_API_KEY tanımlıysa kullanır,
    2) Tanımlı değilse ücretsiz canlı DuckDuckGo anonim hukuk araması yapar,
    3) Her durumda ek olarak resmi Yargıtay/UYAP/Mevzuat doğrulama linklerini ekler.
    """
    findings: list[dict[str, Any]] = []

    if TAVILY_API_KEY:
        try:
            async with httpx.AsyncClient(timeout=18.0) as client:
                for q in queries[:3]:
                    resp = await client.post(
                        "https://api.tavily.com/search",
                        json={"api_key": TAVILY_API_KEY, "query": q, "search_depth": "basic", "max_results": 4},
                    )
                    if resp.status_code == 200:
                        for item in resp.json().get("results", []):
                            findings.append(
                                {
                                    "source": "Tavily Canlı Web",
                                    "title": item.get("title", ""),
                                    "url": item.get("url", ""),
                                    "snippet": (item.get("content") or "")[:480],
                                    "query_used": q,
                                    "is_live": True,
                                }
                            )
        except Exception:
            pass

    elif SERPER_API_KEY:
        try:
            async with httpx.AsyncClient(timeout=18.0) as client:
                for q in queries[:3]:
                    resp = await client.post(
                        "https://google.serper.dev/search",
                        headers={"X-API-KEY": SERPER_API_KEY, "Content-Type": "application/json"},
                        json={"q": q, "gl": "tr", "hl": "tr", "num": 4},
                    )
                    if resp.status_code == 200:
                        for item in resp.json().get("organic", []):
                            findings.append(
                                {
                                    "source": "Serper Canlı Web",
                                    "title": item.get("title", ""),
                                    "url": item.get("link", ""),
                                    "snippet": (item.get("snippet") or "")[:480],
                                    "query_used": q,
                                    "is_live": True,
                                }
                            )
        except Exception:
            pass

    # API anahtarı yoksa veya sonuç azsa ücretsiz canlı DuckDuckGo hukuk aramasını çalıştır
    if len(findings) < 3:
        ddg_hits = await _search_duckduckgo_legal(queries)
        existing_urls = {f.get("url") for f in findings}
        for hit in ddg_hits:
            if hit.get("url") not in existing_urls:
                findings.append(hit)

    # Resmi portal doğrulama hedeflerini de ek olarak sun
    portal_targets = [
        ("Yargıtay Karar Arama Portalı", "https://karararama.yargitay.gov.tr/"),
        ("UYAP Emsal Karar (BAM)", "https://emsal.uyap.gov.tr/"),
    ]
    for idx, q in enumerate(queries[:2]):
        pname, purl = portal_targets[idx % len(portal_targets)]
        findings.append(
            {
                "source": f"{pname} (Anonim Doğrulama Sorgusu)",
                "title": q,
                "url": purl,
                "snippet": "Bu anonimleştirilmiş hukuki sorguyu resmi portalda aratarak tam metin karar doğrulaması yapabilirsiniz.",
                "query_used": q,
                "is_live": False,
            }
        )

    return findings


async def _optional_llm_call(system_prompt: str, user_prompt: str) -> str | None:
    if GEMINI_API_KEY:
        try:
            key = GEMINI_API_KEY.strip()
            if key.startswith("AQ."):
                url = "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent"
            else:
                url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
            async with httpx.AsyncClient(timeout=60.0) as client:
                r = await client.post(
                    url,
                    headers={"Content-Type": "application/json", "x-goog-api-key": key},
                    json={
                        "systemInstruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"role": "user", "parts": [{"text": user_prompt[:45000]}]}],
                        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 4096},
                    },
                )
                if r.status_code == 200:
                    parts = (r.json().get("candidates") or [{}])[0].get("content", {}).get("parts") or []
                    txt = "\n".join(p.get("text", "") for p in parts if p.get("text") and not p.get("thought")).strip()
                    if txt:
                        return txt
        except Exception:
            pass

    if OPENAI_API_KEY:
        try:
            async with httpx.AsyncClient(timeout=60.0) as client:
                r = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {OPENAI_API_KEY}", "Content-Type": "application/json"},
                    json={
                        "model": "gpt-4o-mini",
                        "temperature": 0.2,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt[:45000]},
                        ],
                    },
                )
                if r.status_code == 200:
                    txt = ((r.json().get("choices") or [{}])[0].get("message") or {}).get("content", "").strip()
                    if txt:
                        return txt
        except Exception:
            pass

    return None


def _smart_trim_case_text(text: str, max_chars: int = 55000) -> str:
    """Çok uzun kararlarda başlık/olgular + gerekçe + hüküm fıkrasını eksiksiz korur."""
    clean = (text or "").strip()
    if len(clean) <= max_chars:
        return clean
    head = clean[: int(max_chars * 0.55)]
    tail = clean[-int(max_chars * 0.42) :]
    return f"{head}\n\n[... aradaki uzun tekrar bölümleri özetlendi ...]\n\n{tail}"


def _build_golden_bridge_prompt(
    goal: str,
    law_branch: str,
    client_role: str,
    case_facts: str,
    bozma_warnings: list[dict[str, Any]],
    selected_refs: list[dict[str, Any]],
    web_findings: list[dict[str, Any]],
) -> str:
    """
    Kullanıcının tek bir kelime bile eklemesine gerek kalmadan doğrudan Gemini Pro / Antigravity'ye
    yapıştırıp Türk yargı pratiğine uygun, açık, net ve müvekkil lehine kusursuz dilekçe alacağı
    Altın Standart Pro Köprü Paketi.
    """
    goal_specs = {
        "bozma_analizi": (
            "BOZMA / İSTİNAF SEBEPLERİ ANALİZİ VE UYAP'A HAZIR BAŞVURU DİLEKÇESİ",
            "Önce mahkeme kararındaki tüm usul, esas, delil değerlendirme, tanık/rapor çelişkisi, kusur/ceza/tazminat/nafaka/vekalet ücreti hatalarını "
            "maddeler halinde net bir stratejik tablo olarak çıkar; ardından doğrudan mahkemeye sunulacak eksiksiz İSTİNAF / TEMYİZ dilekçesini yaz.",
        ),
        "istinaf_dilekcesi": (
            "BÖLGE ADLİYE MAHKEMESİNE SUNULACAK EKSİKSİZ İSTİNAF BAŞVURU DİLEKÇESİ",
            "İlk derece mahkemesi kararının müvekkil aleyhine olan tüm kısımlarını tek tek hedef alarak, HMK/CMK istinaf sistematiğine "
            "tam uygun, doğrudan UYAP Doküman Editörü'ne yapıştırılıp sunulabilecek eksiksiz İSTİNAF DİLEKÇESİ yaz.",
        ),
        "temyiz_dilekcesi": (
            "YARGITAY İLGİLİ DAİRESİNE SUNULACAK EKSİKSİZ TEMYİZ DİLEKÇESİ",
            "Yerel mahkeme ve BAM kararındaki açık kanuna aykırılıkları ve yerleşik Yargıtay içtihatlarıyla çelişen noktaları somutlaştırarak "
            "doğrudan UYAP'a sunulabilecek eksiksiz TEMYİZ DİLEKÇESİ yaz.",
        ),
        "dilekce_taslagi": (
            "UYAP'A HAZIR EKSİKSİZ DAVA / SAVUNMA DİLEKÇESİ",
            "Verilen olay, deliller, ofis kaynakları ve emsal karşılaştırmaları ışığında doğrudan mahkemeye sunulabilecek eksiksiz dilekçe metnini yaz.",
        ),
        "karsi_analiz": (
            "KARŞI TARAF İDDİALARINI ÇÜRÜTEN CEVAP / SAVUNMA DİLEKÇESİ",
            "Karşı tarafın her bir iddiasını ve delilini madde madde çürüterek müvekkilin haklılığını somut olgular ve kanun maddeleriyle ortaya koyan "
            "eksiksiz cevap/savunma dilekçesi yaz.",
        ),
    }
    goal_title, goal_instruction = goal_specs.get(goal, goal_specs["bozma_analizi"])

    bozma_lines = "\n".join(
        f"{i+1}. [{w['severity'].upper()}] {w['title']} ({w['statute']})\n   Gerekçe: {w['reason']}"
        for i, w in enumerate(bozma_warnings)
    ) or "(Otomatik kural tetiklenmedi — metni tüm usul, esas, ispat yükü, çelişki ve hesap yönlerinden derinlemesine incele.)"

    refs_lines = "\n\n".join(
        f"{r['tag']} {r['title']} | Konum: {r['location_ref']}\n{r.get('excerpt', '')}"
        for r in selected_refs
    ) or "(Yerel ofis arşivinde ek eşleşme bulunmadı; doğrudan aşağıdaki olay/karar metnine ve mevzuata dayan.)"

    live_webs = [w for w in web_findings if w.get("is_live")]
    web_lines = "\n\n".join(
        f"[WEB-{i+1}] {w.get('title','')} ({w.get('url','')})\n"
        f"Karşılaştırma: {w.get('comparison_note','')}\n"
        f"Özet: {w.get('snippet','')}"
        for i, w in enumerate(live_webs)
    ) or "(Canlı web sonucu dönmedi; uydurma karar numarası yazmadan yalnızca kanun maddeleri ve yerleşik hukuki ilkelerle gerekçelendir.)"

    case_body = _smart_trim_case_text(case_facts, max_chars=55000)

    return (
        "====================================================================\n"
        "ATAHUKUK — ALTIN STANDART PRO KÖPRÜ HUKUKİ ÇALIŞMA PAKETİ\n"
        "(Bu metin tek başına eksiksizdir; ekstra talimat eklemeden doğrudan çalıştırın)\n"
        "====================================================================\n\n"
        "1. ROLÜN VE TARAF KONUMUN:\n"
        f"- Türkiye Cumhuriyeti hukuk sistemine, Yargıtay/BAM/HGK/CGK içtihatlarına ve usul hukukuna tam hakim kıdemli bir avukatsın.\n"
        f"- Hukuk Dalı       : {law_branch}\n"
        f"- Müvekkil Sıfatı  : {client_role}\n"
        f"- İstenen Çıktı    : {goal_title}\n"
        f"- Görev Talimatı   : {goal_instruction}\n\n"
        "2. ZORUNLU HUKUK DİLİ, STRATEJİ VE DOĞRULUK KURALLARI:\n"
        f"- SADECE MÜVEKKİL LEHİNE KONUMLAN: Tüm hukuki nitelendirmeleri, delil değerlendirmelerini, tanık beyanı eleştirilerini ve "
        f"sonuç-istem taleplerini yalnızca ve kesinlikle '{client_role}' lehine kurgula. Müvekkil aleyhine yorum yapma; aleyhe görünen "
        "hususların (tanık beyanı, rapor, karine, vekalet ücreti, kusur oranı vb.) hukuken neden geçersiz, çelişkili veya eksik olduğunu somutça çürüt.\n"
        "- AÇIK, NET VE RESMİ TÜRK HUKUK DİLİ: Devrik veya karmaşık cümleler kurma; saygılı, kararlı, akıcı, başlıkları numaralı ve "
        "mahkeme heyetini ikna eden duru bir dilekçe dili kullan.\n"
        "- SOMUT DELİL VE ÇELİŞKİ BAĞLANTISI: Genel geçer cümleler yerine doğrudan metindeki tarih, tanık adı, rapor tarihi, madde no ve "
        "hüküm fıkrası numaralarına (ör. Hüküm 2, 7, 8, 9, 10, 22 vb.) atıf yaparak itiraz et.\n"
        "- SIFIR UYDURMA ATIF KURALI: Aşağıdaki kaynaklarda veya metinde açıkça geçmeyen hiçbir Yargıtay/BAM Esas veya Karar numarasını "
        "ASLA uydurma. Emsal ilke belirteceksen uydurma numara yazmak yerine 'yerleşik Yargıtay içtihatları uyarınca' ifadesini kullan "
        "ve yalnızca aşağıda verilen gerçek karar numaralarını zikret.\n"
        "- TEK SEFERDE EKSİKSİZ ÇIKTI: Bana soru sorma, özet geçip bırakma. Çıktıyı şu iki net bölüm halinde eksiksiz ver:\n"
        "  BÖLÜM A — KISA STRATEJİK BOZMA / İSTİNAF HATA LİSTESİ (Avukatın hızlı kontrolü için 5-10 madde)\n"
        "  BÖLÜM B — DOĞRUDAN UYAP DOKÜMAN EDİTÖRÜ'NE YAPIŞTIRILABİLİR TAM DİLEKÇE METNİ\n"
        "            (Mahkeme Başlığı → Dosya No → Taraflar ve Vekiller → Konu → Açıklamalar ve Ayrıntılı İtiraz Başlıkları → "
        "            Web/Arşiv Emsal Karşılaştırması → Hukuki Nedenler → Deliller → Net Sonuç ve İstem → Vekil İmza Bloğu)\n\n"
        "====================================================================\n"
        "3. SİSTEM TARAFINDAN TESPİT EDİLEN ÖN BOZMA / HATA UYARILARI\n"
        "====================================================================\n"
        f"{bozma_lines}\n\n"
        "====================================================================\n"
        "4. OFİS ARŞİVİNDEN SEÇİLEN İLGİLİ DİLEKÇE, KANUN VE İÇTİHATLAR\n"
        "====================================================================\n"
        f"{refs_lines}\n\n"
        "====================================================================\n"
        "5. CANLI WEB ARAMASINDAN ERİŞİLEN BENZER KARAR VE HUKUK BULGULARI\n"
        "====================================================================\n"
        f"{web_lines}\n\n"
        "====================================================================\n"
        "6. İNCELENECEK OLAY / MAHKEME GEREKÇELİ KARARI TAM METNİ\n"
        "====================================================================\n"
        f"{case_body}\n"
    )


def _verify_draft_citations(
    draft_text: str,
    case_facts: str,
    selected_refs: list[dict[str, Any]],
    web_findings: list[dict[str, Any]],
) -> dict[str, Any]:
    allowed_blob = case_facts + "\n"
    for r in selected_refs:
        allowed_blob += f" {r.get('title','')} {r.get('location_ref','')} {r.get('excerpt','')} {r.get('full_text_head','')}"
    for w in web_findings:
        allowed_blob += f" {w.get('title','')} {w.get('snippet','')}"

    allowed_nums = {re.sub(r"\s+", "", m.group(0)) for m in _CASE_NUM_EXTRACT_RE.finditer(allowed_blob)}
    draft_nums = sorted({re.sub(r"\s+", "", m.group(0)) for m in _CASE_NUM_EXTRACT_RE.finditer(draft_text or "")})

    verified = [n for n in draft_nums if n in allowed_nums]
    unverified = [n for n in draft_nums if n not in allowed_nums]

    source_list = [
        {
            "tag": r.get("tag", f"[KAYNAK-{i+1}]"),
            "title": r.get("title", ""),
            "location_ref": r.get("location_ref", ""),
            "library_type": r.get("library_type", ""),
            "doc_id": r.get("doc_id", ""),
        }
        for i, r in enumerate(selected_refs)
    ]

    return {
        "is_safe": len(unverified) == 0,
        "verified_numbers": verified,
        "unverified_numbers": unverified,
        "source_list": source_list,
        "warning_message": (
            "DİKKAT: Taslakta kaynaklarda doğrulanamayan şu dosya/karar numaraları tespit edildi: "
            + ", ".join(unverified)
            if unverified
            else "Tüm atıflar ve karar numaraları seçilmiş kaynaklarla doğrulandı (sıfır uydurma atıf)."
        ),
    }


def build_legal_agent_graph(db: Session, user: User):
    def analyze_case(state: LegalState) -> LegalState:
        combined = f"{state.get('query', '')}\n{state.get('case_facts', '')}".strip()
        statutes = extract_statutes(combined)
        warnings = _detect_bozma_warnings(combined)
        # Uzun metinlerde web sorgusu için öz ve anlamlı ilk 4000 + son 2500 karakteri anonimleştir
        sample_for_privacy = combined if len(combined) <= 7000 else (combined[:4000] + "\n" + combined[-2500:])
        priv = sanitize_legal_query_with_report(sample_for_privacy, extra_names=state.get("extra_mask_names"))
        return {
            "sanitized_query": priv.sanitized_text,
            "privacy_masked_counts": priv.masked_counts,
            "detected_statutes": [[law, num] for law, num in statutes],
            "bozma_warnings": warnings,
            "step_log": [f"Olay/karar analiz edildi: {len(statutes)} kanun maddesi, {len(warnings)} olası bozma/istinaf sebebi tespit edildi."],
        }

    async def retrieve_local(state: LegalState) -> LegalState:
        facts = state.get("case_facts", "")
        # Uzun kararlarda hem başlık/özet hem gerekçe/hüküm kısımlarından arama sinyali al
        search_q = f"{state.get('query', '')} {facts[:1200]} {facts[-1200:] if len(facts) > 2400 else ''}"
        for w in state.get("bozma_warnings", [])[:4]:
            search_q += f" {w['statute']} {w['title']}"

        local_docs = hybrid_search(
            db=db,
            user=user,
            query=search_q,
            top_k=12,
            include_petitions=state.get("include_petitions", True),
            source_categories=state.get("source_categories") or ["mevzuat", "doktrin", "makale", "ictihat"],
            include_precedents=True,
        )

        if is_qdrant_configured():
            q_hits = await search_qdrant(state.get("sanitized_query") or state.get("query", ""), top_k=5)
            existing_ids = {d["doc_id"] for d in local_docs if d.get("doc_id")}
            for qh in q_hits:
                if qh.get("doc_id") not in existing_ids:
                    local_docs.append(qh)

        log = list(state.get("step_log", []))
        log.append(f"Yerel arşiv & içtihat havuzu tarandı: {len(local_docs)} aday kaynak bulundu.")
        return {"local_docs": local_docs, "step_log": log}

    async def search_web_legal(state: LegalState) -> LegalState:
        statutes_tuples = [(s[0], s[1]) for s in state.get("detected_statutes", [])]
        bozma_kws = [w["web_kw"] for w in state.get("bozma_warnings", [])[:3]]
        queries = build_anonymized_web_queries(
            query=state.get("sanitized_query") or state.get("query", ""),
            law_branch=state.get("law_branch", ""),
            detected_statutes=statutes_tuples,
            bozma_keywords=bozma_kws,
        )

        if state.get("use_web_search", True):
            raw_findings = await _run_external_web_search(queries)
            findings = _enrich_web_comparisons(
                raw_findings,
                case_facts=state.get("case_facts", ""),
                detected_statutes=state.get("detected_statutes", []),
                bozma_warnings=state.get("bozma_warnings", []),
            )
        else:
            findings = []

        log = list(state.get("step_log", []))
        live_count = sum(1 for f in findings if f.get("is_live"))
        log.append(
            f"Anonim web & benzer karar araması tamamlandı ({len(queries)} temiz sorgu, {live_count} canlı web/içtihat sonucu karşılaştırıldı)."
        )
        return {"web_queries": queries, "web_findings": findings, "step_log": log}

    async def reason_and_filter(state: LegalState) -> LegalState:
        local_docs = state.get("local_docs", [])
        web_findings = state.get("web_findings", [])
        selected: list[dict[str, Any]] = []
        filtered_out: list[dict[str, Any]] = []

        for d in local_docs:
            flags: list[str] = []
            if d.get("client_side") == "aleyhe":
                flags.append("Aleyhe / Karşı Görüş — ayırt edilmeli")
            if d.get("year") and int(d["year"]) < 2016:
                flags.append(f"Eski tarihli ({d['year']}) — güncellik teyit edilmeli")

            item = dict(d)
            item["flags"] = flags
            if d.get("score", 0) >= 1.5 and len(selected) < 8:
                prefix = (
                    "EMSAL"
                    if d.get("library_type") == "precedent"
                    else ("DİLEKÇE" if d.get("library_type") == "petition" else "KAYNAK")
                )
                item["tag"] = f"[{prefix}-{len(selected) + 1}]"
                selected.append(item)
            else:
                item["filter_reason"] = "Düşük eşleşme puanı" if d.get("score", 0) < 1.5 else "Üst kaynak limiti"
                filtered_out.append(item)

        live_webs = [w for w in web_findings if w.get("is_live")]
        notes_lines = [
            f"• İncelenen metin uzunluğu: {len(state.get('case_facts', '')):,} karakter | Müvekkil Konumu: {state.get('client_role', 'Müvekkil')}.",
            f"• İncelenen aday yerel kaynak: {len(local_docs)} → Seçilen doğrudan ilgili: {len(selected)}, Elenen: {len(filtered_out)}.",
            f"• Canlı web/içtihat taraması: {len(live_webs)} benzer karar/makale olayımızla karşılaştırıldı.",
            f"• Tespit edilen kanun maddeleri: {', '.join(f'{l.upper()} m. {n}' for l, n in state.get('detected_statutes', [])[:15]) or 'Metinde açık madde no yok'}.",
            f"• Bozma / İstinaf sebebi ön uyarısı sayısı: {len(state.get('bozma_warnings', []))}.",
        ]
        for w in state.get("bozma_warnings", []):
            notes_lines.append(f"  - [{w['severity'].upper()}] {w['title']} ({w['statute']})")
        if live_webs:
            notes_lines.append("• Web Benzer Karar Karşılaştırma Özeti:")
            for w in live_webs[:4]:
                notes_lines.append(f"  - {w['title'][:110]} → {w.get('comparison_note', '')}")

        reasoning_notes = "\n".join(notes_lines)

        llm_reason = await _optional_llm_call(
            system_prompt=(
                "Sen kıdemli bir Yargıtay/İstinaf inceleme avukatısın. Verilen karar/olayı yalnızca müvekkil "
                f"({state.get('client_role', 'Müvekkil')}) lehine incele; mahkeme hatalarını, çelişkileri ve "
                "web/yerel karar karşılaştırmalarını 6-10 net madde halinde yaz. Kaynakta olmayan karar numarası ASLA uydurma."
            ),
            user_prompt=(
                f"Olay/Karar:\n{_smart_trim_case_text(state.get('case_facts',''), 12000)}\n\n"
                f"Ön Analiz:\n{reasoning_notes}\n\n"
                f"Seçilen Kaynaklar:\n"
                + "\n".join(f"{r['tag']} {r['title']} ({r['location_ref']}): {r['excerpt'][:300]}" for r in selected)
            ),
        )
        if llm_reason:
            reasoning_notes = llm_reason

        log = list(state.get("step_log", []))
        log.append(f"Akıl yürütme, web karşılaştırması & eleme tamamlandı: {len(selected)} yerel + {len(live_webs)} web kaynağı derlendi.")
        return {
            "selected_refs": selected,
            "filtered_out_refs": filtered_out,
            "reasoning_notes": reasoning_notes,
            "step_log": log,
        }

    async def draft_petition(state: LegalState) -> LegalState:
        selected = state.get("selected_refs", [])
        warnings = state.get("bozma_warnings", [])
        web_findings = state.get("web_findings", [])
        goal = state.get("goal", "bozma_analizi")
        client_role = state.get("client_role", "Müvekkil")
        law_branch = state.get("law_branch", "Genel")

        pro_bridge_prompt = _build_golden_bridge_prompt(
            goal=goal,
            law_branch=law_branch,
            client_role=client_role,
            case_facts=state.get("case_facts", ""),
            bozma_warnings=warnings,
            selected_refs=selected,
            web_findings=web_findings,
        )

        llm_draft = await _optional_llm_call(
            system_prompt=(
                "Sen kıdemli bir Türk hukuku dilekçe yazarısın. Verilen Altın Standart paketteki tüm kurallara harfiyen uyarak "
                "doğrudan UYAP Doküman Editörü'ne aktarılabilecek eksiksiz, açık, net ve müvekkil lehine dilekçe üret. "
                "Kaynakta olmayan Esas/Karar numarası ASLA uydurma."
            ),
            user_prompt=pro_bridge_prompt,
        )

        if llm_draft:
            draft_text = llm_draft
        else:
            bozma_section = (
                "\n\n".join(f"{i+1}. {w['title']} ({w['statute']}):\n   {w['reason']}" for i, w in enumerate(warnings))
                if warnings
                else "1. Yerel mahkeme kararı usul ve yasaya aykırı olup eksik inceleme, delillerin hatalı değerlendirilmesi ve yetersiz gerekçe içermektedir."
            )
            refs_section = (
                "\n".join(f"- {r['tag']} {r['title']} ({r['location_ref']})" for r in selected)
                if selected
                else "- Dosya kapsamı ve ilgili kanun hükümleri."
            )
            live_webs = [w for w in web_findings if w.get("is_live")]
            web_section = (
                "\n".join(f"- {w['title']} ({w.get('comparison_note', '')})" for w in live_webs[:5])
                if live_webs
                else "- Güncel Yargıtay yerleşik içtihatları (Pro Köprü paketiyle detaylı genişletilebilir)."
            )
            draft_text = (
                "İLGİLİ BÖLGE ADLİYE MAHKEMESİ / YARGITAY İLGİLİ DAİRESİ SAYIN BAŞKANLIĞINA\n"
                "(Gönderilmek Üzere İlgili İlk Derece Mahkemesine)\n\n"
                f"MÜVEKKİL ({client_role}) : [Müvekkil Adı Soyadı]\n"
                "VEKİLİ                     : Av. [Ad Soyad] — AtaHukuk\n"
                "KONU                       : Usul ve yasaya aykırı kararın müvekkil lehine KALDIRILMASI / BOZULMASI talepli dilekçemizdir.\n\n"
                "I. AÇIKLAMALAR VE TESPİT EDİLEN BOZMA / İSTİNAF SEBEPLERİMİZ:\n\n"
                f"{bozma_section}\n\n"
                "II. DAYANILAN DOĞRULANMIŞ OFİS KAYNAKLARI VE MEVZUAT:\n"
                f"{refs_section}\n\n"
                "III. WEB TARAMASI İLE KARŞILAŞTIRILAN İLGİLİ İÇTİHAT VE KAYNAKLAR:\n"
                f"{web_section}\n\n"
                "IV. SONUÇ VE İSTEM:\n"
                "Yukarıda arz ve izah olunan usul ve esas yönünden bozma/kaldırma sebepleri ile Sayın Mahkemenizce "
                f"re'sen gözetilecek hususlar doğrultusunda, hukuka aykırı yerel mahkeme kararının müvekkil ({client_role}) "
                "lehine KALDIRILMASINA / BOZULMASINA, yargılama giderleri ile vekalet ücretinin karşı tarafa yükletilmesine "
                "karar verilmesini vekaleten saygıyla arz ve talep ederiz.\n\n"
                "                                                        Vekili\n"
                "                                                  Av. [Ad Soyad]\n"
            )

        log = list(state.get("step_log", []))
        log.append("Müvekkil lehine dilekçe taslağı ve eksiksiz Altın Standart Pro Köprü paketi derlendi.")
        return {
            "draft_petition": draft_text,
            "pro_bridge_prompt": pro_bridge_prompt,
            "step_log": log,
        }

    def verify_citations(state: LegalState) -> LegalState:
        audit = _verify_draft_citations(
            draft_text=state.get("draft_petition", ""),
            case_facts=state.get("case_facts", ""),
            selected_refs=state.get("selected_refs", []),
            web_findings=state.get("web_findings", []),
        )
        log = list(state.get("step_log", []))
        log.append(f"Atıf güvenliği doğrulaması tamamlandı: {'GÜVENLİ' if audit['is_safe'] else 'UYARI VAR'}.")
        return {"citation_audit": audit, "step_log": log}

    graph = StateGraph(LegalState)
    graph.add_node("analyze_case", analyze_case)
    graph.add_node("retrieve_local", retrieve_local)
    graph.add_node("search_web_legal", search_web_legal)
    graph.add_node("reason_and_filter", reason_and_filter)
    graph.add_node("draft_petition", draft_petition)
    graph.add_node("verify_citations", verify_citations)

    graph.set_entry_point("analyze_case")
    graph.add_edge("analyze_case", "retrieve_local")
    graph.add_edge("retrieve_local", "search_web_legal")
    graph.add_edge("search_web_legal", "reason_and_filter")
    graph.add_edge("reason_and_filter", "draft_petition")
    graph.add_edge("draft_petition", "verify_citations")
    graph.add_edge("verify_citations", END)

    return graph.compile()
