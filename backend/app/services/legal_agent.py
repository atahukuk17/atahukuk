"""
AtaHukuk LangGraph Akıl Yürüten Hukuk Asistanı (legal_agent.py)

Graf Akışı:
  analyze_case -> retrieve_local -> search_web_legal -> reason_and_filter -> draft_petition -> verify_citations -> END

Özellikler:
- Mahkeme kararındaki usul/esas hatalarını ve Yargıtay bozma sebeplerini otomatik tarar.
- Yerel arşiv (dilekçeler, kanunlar, doktrin, doğrulanmış emsaller) + opsiyonel Qdrant Cloud hibrit araması yapar.
- Dış web araması (Tavily / Serper) öncesi legal_privacy.sanitize_legal_query ile TC/e-posta/dosya no gizler.
- Kaynakta olmayan Esas/Karar numarası uydurulmasını engelleyen doğrulama adımı (verify_citations) çalıştırır.
- Harici LLM anahtarı (GEMINI_API_KEY / OPENAI_API_KEY) tanımlıysa kullanır; yoksa sıfır maliyetli
  yerel deterministik derleme + Pro Köprü paketi üretir.
"""

import re
from typing import Any, TypedDict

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
        "web_kw": "CMK 216 son söz verilmemesi bozma",
    },
    {
        "id": "gerekcesiz_karar",
        "title": "Gerekçesiz veya Yetersiz Gerekçeli Karar",
        "statute": "Anayasa m. 141/3, HMK m. 297, CMK m. 230 & m. 289/1-g",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["gerekce", "gerekcesiz", "neden reddedildigi", "soyut ifade", "tartisilmadan", "degerlendirilmeden"],
        "reason": "Kararda iddia ve savunmaların dayandığı delillerin neden kabul veya reddedildiği somut biçimde tartışılmalıdır; soyut ve kalıp ifadelerle kurulan hüküm bozma sebebidir.",
        "web_kw": "gerekçesiz karar HMK 297 CMK 230 bozma",
    },
    {
        "id": "hukuka_aykiri_delil",
        "title": "Hukuka Aykırı Elde Edilen Delilin Hükme Esas Alınması",
        "statute": "Anayasa m. 38/6, CMK m. 206/2-a & m. 217/2, HMK m. 189/2",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["hukuka aykiri delil", "arama karari olmadan", "hakim karari olmadan", "yasak delil", "izinsiz kayit", "usulsüz arama"],
        "reason": "Kanuna aykırı olarak elde edilen bulgular delil olarak kabul edilemez ve hükme esas alınamaz; bu delile dayanılarak kurulan hüküm kesin bozma sebebidir.",
        "web_kw": "hukuka aykırı delil CMK 217 bozma",
    },
    {
        "id": "eksik_inceleme_bilirkisi",
        "title": "Eksik İnceleme / Çelişkili Bilirkişi Raporuyla Hüküm Kurulması",
        "statute": "HMK m. 266-282, CMK m. 63-67",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["bilirkisi", "eksik inceleme", "celiskili rapor", "ek rapor", "itirazimiz karsilanma", "kesif yapilma"],
        "reason": "Bilirkişi raporları arasındaki çelişki giderilmeden veya taraf itirazlarını karşılayan ek/yeni kurul raporu alınmadan eksik incelemeyle hüküm kurulması yerleşik Yargıtay bozma sebebidir.",
        "web_kw": "eksik inceleme bilirkişi raporu çelişki bozma",
    },
    {
        "id": "hukuki_dinlenilme",
        "title": "Hukuki Dinlenilme Hakkı ve Savunma Hakkının Kısıtlanması",
        "statute": "Anayasa m. 36, HMK m. 27, CMK m. 147 & m. 289/1-h",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["dinlenilme hakki", "tanik dinlenmedi", "tanigimiz dinlen", "savunma hakki", "teblig edilmeden", "usulsüz tebligat", "taraf teskili"],
        "reason": "Tarafların açıklama ve ispat hakkı tanınmadan, usulüne uygun tebligat yapılmadan veya kritik tanık/delil toplanmadan karar verilmesi bozma sebebidir.",
        "web_kw": "HMK 27 hukuki dinlenilme hakkı ihlali bozma",
    },
    {
        "id": "zamanasimi_hak_dusurucu",
        "title": "Zamanaşımı veya Hak Düşürücü Sürenin Gözetilmesi Hatası",
        "statute": "TCK m. 66-67, TBK m. 146, HMK m. 114",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["zamanasimi", "hak dusurucu", "suresinde degil", "dava zamanasimi", "sure asimi"],
        "reason": "Dava zamanaşımı ve hak düşürücü süre kamu düzenine ilişkin hallerde re'sen gözetilir; hatalı süre hesabı veya zamanaşımının dolmasına rağmen hüküm kurulması bozma sebebidir.",
        "web_kw": "zamanaşımı hak düşürücü süre bozma",
    },
    {
        "id": "gorev_yetki_hatasi",
        "title": "Görev veya Kesin Yetki Kuralına Aykırılık",
        "statute": "HMK m. 1, m. 114/1-c, CMK m. 4-5, CMK m. 289/1-e",
        "severity": "yuksek",
        "branch": "Genel",
        "triggers": ["gorevsiz", "gorevli mahkeme", "kesin yetki", "yetkisiz", "is mahkemesi gorevli", "ticaret mahkemesi gorevli", "agir ceza gorevli"],
        "reason": "Görev ve kesin yetki dava şartı olup yargılamanın her aşamasında re'sen incelenir; görevsiz mahkemece esas hakkında karar verilmesi mutlak bozma sebebidir.",
        "web_kw": "görevsiz mahkeme dava şartı bozma",
    },
    {
        "id": "taleple_baglilik",
        "title": "Taleple Bağlılık İlkesinin İhlali (Talepten Fazla veya Farklı Hüküm)",
        "statute": "HMK m. 26",
        "severity": "orta",
        "branch": "Hukuk",
        "triggers": ["talepten fazla", "taleple baglilik", "talep edilmeyen", "fazlaya hukmed", "islah olmadan"],
        "reason": "Hakim tarafların talep sonuçlarıyla bağlıdır; ondan fazlasına veya başka bir şeye karar veremez (HMK m. 26).",
        "web_kw": "HMK 26 taleple bağlılık ilkesi bozma",
    },
    {
        "id": "tck_bireysellestirme",
        "title": "Ceza Bireyselleştirme, TCK m. 62 / HAGB / Lehe Kanun Değerlendirme Eksikliği",
        "statute": "TCK m. 7/2, m. 50, m. 51, m. 61, m. 62, CMK m. 231",
        "severity": "orta",
        "branch": "Ceza Hukuku",
        "triggers": ["takdiri indirim", "tck 62", "hagb", "hukmun aciklanmasinin geri", "erteleme", "lehe kanun", "alt sinirdan uzaklas", "temel ceza"],
        "reason": "Alt sınırdan uzaklaşılırken veya TCK m. 62 / erteleme / HAGB uygulanmazken dosya kapsamına uygun somut ve yasal gerekçe gösterilmemesi bozma sebebidir.",
        "web_kw": "TCK 62 takdiri indirim alt sınırdan uzaklaşma bozma",
    },
    {
        "id": "mesru_mudafaa_haksiz_tahrik",
        "title": "Meşru Müdafaa / Haksız Tahrik İndiriminin Değerlendirilmemesi",
        "statute": "TCK m. 25, m. 27/2, m. 29",
        "severity": "yuksek",
        "branch": "Ceza Hukuku",
        "triggers": ["mesru mudafaa", "haksiz tahrik", "tck 25", "tck 29", "ilk haksiz hareket", "sinirin asilmasi"],
        "reason": "İlk haksız hareketin kimden kaynaklandığı araştırılmadan veya TCK m. 25 / m. 29 şartları tartışılmadan mahkumiyet kurulması Yargıtay Ceza Dairelerince bozma sebebi sayılır.",
        "web_kw": "TCK 25 meşru müdafaa TCK 29 haksız tahrik bozma",
    },
    {
        "id": "is_hukuku_fesih_hesap",
        "title": "İş Hukukunda Feshin Son Çare İlkesi / Kıdem-Fazla Mesai Hesap Hatası",
        "statute": "4857 sayılı İş Kanunu m. 18-25, m. 41",
        "severity": "orta",
        "branch": "İş Hukuku",
        "triggers": ["ise iade", "gecersiz fesih", "kidem tazminati", "fazla mesai", "hakkaniyet indirimi", "son care", "savunma alinmadan fesih"],
        "reason": "İşçinin savunması alınmadan yapılan fesih (İş K. m. 19), feshin son çare olması ilkesinin gözetilmemesi veya fazla mesai hesabında hakkaniyet indiriminin tartışılmaması bozma sebebidir.",
        "web_kw": "4857 geçersiz fesih savunma alınmadan bozma",
    },
]


class LegalState(TypedDict, total=False):
    query: str
    case_facts: str
    law_branch: str
    client_role: str
    goal: str  # "bozma_analizi" | "dilekce_taslagi" | "karsi_analiz"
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


async def _run_external_web_search(queries: list[str]) -> list[dict[str, Any]]:
    """
    TAVILY_API_KEY veya SERPER_API_KEY tanımlıysa yalnızca ANONİMLEŞTİRİLMİŞ
    hukuki sorgularla canlı web araması yapar; anahtar yoksa resmi portal
    doğrulama hedeflerini döndürür.
    """
    findings: list[dict[str, Any]] = []

    if TAVILY_API_KEY:
        try:
            async with httpx.AsyncClient(timeout=18.0) as client:
                for q in queries[:2]:
                    resp = await client.post(
                        "https://api.tavily.com/search",
                        json={
                            "api_key": TAVILY_API_KEY,
                            "query": q,
                            "search_depth": "basic",
                            "max_results": 4,
                        },
                    )
                    if resp.status_code == 200:
                        for item in resp.json().get("results", []):
                            findings.append(
                                {
                                    "source": "Tavily Web",
                                    "title": item.get("title", ""),
                                    "url": item.get("url", ""),
                                    "snippet": (item.get("content") or "")[:450],
                                    "query_used": q,
                                    "is_live": True,
                                }
                            )
        except Exception as exc:
            findings.append({"source": "Web Uyarısı", "title": "Tavily bağlantı hatası", "url": "", "snippet": str(exc)[:200], "is_live": False})

    elif SERPER_API_KEY:
        try:
            async with httpx.AsyncClient(timeout=18.0) as client:
                for q in queries[:2]:
                    resp = await client.post(
                        "https://google.serper.dev/search",
                        headers={"X-API-KEY": SERPER_API_KEY, "Content-Type": "application/json"},
                        json={"q": q, "gl": "tr", "hl": "tr", "num": 4},
                    )
                    if resp.status_code == 200:
                        for item in resp.json().get("organic", []):
                            findings.append(
                                {
                                    "source": "Serper Web",
                                    "title": item.get("title", ""),
                                    "url": item.get("link", ""),
                                    "snippet": (item.get("snippet") or "")[:450],
                                    "query_used": q,
                                    "is_live": True,
                                }
                            )
        except Exception as exc:
            findings.append({"source": "Web Uyarısı", "title": "Serper bağlantı hatası", "url": "", "snippet": str(exc)[:200], "is_live": False})

    # Canlı web API anahtarı yoksa veya sonuç azsa resmi portal doğrulama hedefleri ekle
    if not findings:
        portal_targets = [
            ("Yargıtay Karar Arama", "https://karararama.yargitay.gov.tr/"),
            ("UYAP Emsal Karar (BAM)", "https://emsal.uyap.gov.tr/"),
            ("Mevzuat Bilgi Sistemi", "https://www.mevzuat.gov.tr/"),
        ]
        for idx, q in enumerate(queries[:3]):
            pname, purl = portal_targets[idx % len(portal_targets)]
            findings.append(
                {
                    "source": f"{pname} (Anonim Sorgu)",
                    "title": q,
                    "url": purl,
                    "snippet": "Canlı web arama anahtarı (TAVILY_API_KEY / SERPER_API_KEY) tanımlı değil; anonimleştirilmiş bu sorguyu resmi portalda veya Pro Köprü ile doğrulayabilirsiniz.",
                    "query_used": q,
                    "is_live": False,
                }
            )

    return findings


async def _optional_llm_call(system_prompt: str, user_prompt: str) -> str | None:
    """
    Ortam değişkeninde GEMINI_API_KEY veya OPENAI_API_KEY tanımlıysa opsiyonel akıl yürütme /
    yazım çağrısı yapar; tanımlı değilse None döner (Pro Köprü / yerel mod devreye girer).
    """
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
                        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 3072},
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
                            {"role": "user", "content": user_prompt},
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


_CASE_NUM_EXTRACT_RE = re.compile(r"\b(?:19|20)\d{2}\s*/\s*\d{1,7}\b")


def _verify_draft_citations(
    draft_text: str,
    case_facts: str,
    selected_refs: list[dict[str, Any]],
    web_findings: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Hukuki Atıf Güvenliği:
    Dilekçe taslağında geçen tüm YYYY/NNNN biçimindeki Esas/Karar numaralarını tarar;
    seçilen yerel kaynaklarda, web bulgularında veya kullanıcının kendi olay metninde
    geçmeyen numaraları 'UNVERIFIED' olarak işaretler.
    """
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
    """
    Her istek için veritabanı ve kullanıcı gizlilik bağlamına bağlı derlenmiş
    LangGraph StateGraph(LegalState) nesnesini döndürür.
    """

    def analyze_case(state: LegalState) -> LegalState:
        combined = f"{state.get('query', '')}\n{state.get('case_facts', '')}".strip()
        statutes = extract_statutes(combined)
        warnings = _detect_bozma_warnings(combined)
        priv = sanitize_legal_query_with_report(combined, extra_names=state.get("extra_mask_names"))
        return {
            "sanitized_query": priv.sanitized_text,
            "privacy_masked_counts": priv.masked_counts,
            "detected_statutes": [[law, num] for law, num in statutes],
            "bozma_warnings": warnings,
            "step_log": [f"Olay analiz edildi: {len(statutes)} kanun maddesi, {len(warnings)} olası bozma sebebi tespit edildi."],
        }

    async def retrieve_local(state: LegalState) -> LegalState:
        search_q = f"{state.get('query', '')} {state.get('case_facts', '')[:1200]}"
        for w in state.get("bozma_warnings", [])[:3]:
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

        # Qdrant Cloud tanımlıysa kalıcı dış vektör deposundan da sonuçları birleştir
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
        bozma_kws = [w["web_kw"] for w in state.get("bozma_warnings", [])[:2]]
        queries = build_anonymized_web_queries(
            query=state.get("sanitized_query") or state.get("query", ""),
            law_branch=state.get("law_branch", ""),
            detected_statutes=statutes_tuples,
            bozma_keywords=bozma_kws,
        )

        if state.get("use_web_search", True):
            findings = await _run_external_web_search(queries)
        else:
            findings = []

        log = list(state.get("step_log", []))
        live_count = sum(1 for f in findings if f.get("is_live"))
        log.append(
            f"Anonim web araması tamamlandı ({len(queries)} temiz sorgu, {live_count} canlı web sonucu, PII maskeli)."
        )
        return {"web_queries": queries, "web_findings": findings, "step_log": log}

    async def reason_and_filter(state: LegalState) -> LegalState:
        local_docs = state.get("local_docs", [])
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

        # Opsiyonel LLM akıl yürütme notu (anahtar varsa canlı, yoksa deterministik hukuki analiz)
        notes_lines = [
            f"• İncelenen aday yerel kaynak: {len(local_docs)} → Seçilen doğrudan ilgili: {len(selected)}, Elenen: {len(filtered_out)}.",
            f"• Tespit edilen kanun maddeleri: {', '.join(f'{l.upper()} m. {n}' for l, n in state.get('detected_statutes', [])) or 'Metinde açık madde no yok'}.",
            f"• Bozma sebebi / mahkeme hata uyarısı sayısı: {len(state.get('bozma_warnings', []))}.",
        ]
        for w in state.get("bozma_warnings", []):
            notes_lines.append(f"  - [{w['severity'].upper()}] {w['title']} ({w['statute']})")

        reasoning_notes = "\n".join(notes_lines)

        llm_reason = await _optional_llm_call(
            system_prompt=(
                "Sen kıdemli bir Yargıtay/İstinaf inceleme hukukçususun. Verilen olay, bozma sebebi ön uyarıları, "
                "yerel kaynaklar ve web bulgularını değerlendirerek 5-8 maddelik net bir akıl yürütme ve çelişki "
                "elemesi raporu yaz. Kaynakta olmayan karar numarası ASLA uydurma."
            ),
            user_prompt=(
                f"Olay:\n{state.get('case_facts','')[:3000]}\n\n"
                f"Ön Bozma Uyarıları:\n{reasoning_notes}\n\n"
                f"Seçilen Kaynaklar:\n"
                + "\n".join(f"{r['tag']} {r['title']} ({r['location_ref']}): {r['excerpt'][:300]}" for r in selected)
            ),
        )
        if llm_reason:
            reasoning_notes = llm_reason

        log = list(state.get("step_log", []))
        log.append(f"Akıl yürütme & eleme tamamlandı: {len(selected)} kaynak seçildi, {len(filtered_out)} kaynak elendi.")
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

        refs_text = "\n".join(
            f"{r['tag']} {r['title']} | {r['location_ref']}\n{r.get('excerpt', '')}" for r in selected
        )
        web_text = "\n".join(
            f"[WEB-{i+1}] {w.get('title','')} ({w.get('url','')}): {w.get('snippet','')}"
            for i, w in enumerate(web_findings)
            if w.get("is_live")
        )
        bozma_text = "\n".join(
            f"- {w['title']} ({w['statute']}): {w['reason']}" for w in warnings
        )

        # Her zaman hazır Pro Köprü Paketi üret (API anahtarı olmayan kullanıcılar için tek tık kopyala!)
        pro_bridge_prompt = (
            "=== ATAHUKUK LANGGRAPH AKIL YÜRÜTEN HUKUK ASİSTANI PAKETİ ===\n"
            f"GÖREV: {goal} | Hukuk Dalı: {state.get('law_branch','Genel')} | Müvekkil Sıfatı: {state.get('client_role','Müvekkil')}\n"
            "KESİN KURAL: Aşağıdaki kaynaklarda metni açıkça bulunmayan hiçbir Yargıtay/BAM/Danıştay Esas veya Karar "
            "numarasını ASLA uydurma. Mahkemenin usul ve esas hatalarını bozma sebepleriyle birlikte madde madde ortaya koy "
            "ve doğrudan UYAP'a aktarılabilir dilekçe metnini üret.\n\n"
            f"--- OLAY ÖZETİ / KARAR METNİ ---\n{state.get('case_facts','')}\n\n"
            f"--- TESPİT EDİLEN BOZMA SEBEPLERİ & USUL HATALARI ---\n{bozma_text or '(Otomatik kural tetiklenmedi — metni usul ve esas yönünden derin incele)'}\n\n"
            f"--- SEÇİLMİŞ YEREL ARŞİV, KANUN & İÇTİHAT KAYNAKLARI ---\n{refs_text or '(Yerel arşivde eşleşen ek kaynak bulunamadı)'}\n\n"
            f"--- ANONİM WEB BULGULARI ---\n{web_text or '(Canlı web sonucu yok; güncel Yargıtay/mevzuat doğrulaması yap)'}\n"
        )

        llm_draft = await _optional_llm_call(
            system_prompt=(
                "Sen kıdemli bir Türk hukuku dilekçe yazarısın. Verilen seçilmiş kaynaklara ve tespit edilen "
                "bozma sebeplerine dayanarak doğrudan UYAP Editör'e aktarılabilecek eksiksiz dilekçe taslağı yaz. "
                "Kaynakta olmayan Esas/Karar numarası veya tarih ASLA uydurma."
            ),
            user_prompt=pro_bridge_prompt,
        )

        if llm_draft:
            draft_text = llm_draft
        else:
            # Deterministik yerel derleme (API anahtarı olmadan bile hemen UYAP .UDF'ye hazır yapısal taslak!)
            bozma_section = (
                "\n".join(f"{i+1}. {w['title']} ({w['statute']}):\n   {w['reason']}" for i, w in enumerate(warnings))
                if warnings
                else "1. Yerel mahkeme kararı usul ve yasaya aykırı olup eksik inceleme ve hatalı hukuki nitelendirme içermektedir."
            )
            refs_section = (
                "\n".join(f"- {r['tag']} {r['title']} ({r['location_ref']})" for r in selected)
                if selected
                else "- İlgili mevzuat ve dosya kapsamı."
            )
            draft_text = (
                "İLGİLİ BÖLGE ADLİYE MAHKEMESİ / YARGITAY İLGİLİ DAİRESİ SAYIN BAŞKANLIĞINA\n"
                "(Gönderilmek Üzere İlgili İlk Derece Mahkemesine)\n\n"
                f"MÜVEKKİL ({state.get('client_role', 'Müvekkil')}) : [Ad Soyad / Ünvan]\n"
                "VEKİLİ                     : Av. [Ad Soyad] - AtaHukuk\n"
                "KONU                       : Usul ve yasaya aykırı kararın BOZULMASI / KALDIRILMASI talepli dilekçemizdir.\n\n"
                "AÇIKLAMALAR VE BOZMA SEBEPLERİMİZ:\n\n"
                f"{bozma_section}\n\n"
                "OLAY ÖZETİ VE DEĞERLENDİRME:\n"
                f"{state.get('case_facts', '').strip()[:1800]}\n\n"
                "DAYANILAN DOĞRULANMIŞ OFİS KAYNAKLARI, MEVZUAT VE İÇTİHATLAR:\n"
                f"{refs_section}\n\n"
                "SONUÇ VE İSTEM:\n"
                "Yukarıda arz ve izah olunan usul ve esas yönünden bozma sebepleri ile re'sen gözetilecek hususlar "
                "doğrultusunda hukuka aykırı kararın BOZULMASINA / KALDIRILMASINA karar verilmesini vekaleten "
                "saygıyla arz ve talep ederiz.\n\n"
                "                                                        Vekili\n"
                "                                                  Av. [Ad Soyad]\n"
            )

        log = list(state.get("step_log", []))
        log.append("Dilekçe taslağı ve Pro Köprü paketi derlendi.")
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
