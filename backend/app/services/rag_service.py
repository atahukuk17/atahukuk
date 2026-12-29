import re
from dataclasses import dataclass

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import Document, DocumentChunk, DocumentPermission, Precedent, User
from app.services.text_utils import turkish_normalize

_STOPWORDS = {
    "ve", "veya", "ile", "icin", "gibi", "olan", "bir", "bu", "su", "da", "de",
    "daha", "cok", "her", "kadar", "gore", "uzere", "olarak", "tarafindan",
    "ilgili", "hakkinda", "dilekce", "dilekcesi", "yaz", "hazirla", "ekle", "lutfen",
    "muvekkil", "mahkeme", "mahkemesi", "karar", "sayili", "madde", "kanun",
}


@dataclass
class RetrievedContextItem:
    ref_tag: str
    doc_id: str
    title: str
    library_type: str
    source_category: str
    law_branch: str
    location_ref: str
    excerpt: str
    score: float


def _extract_query_terms(query: str) -> list[str]:
    norm = turkish_normalize(query)
    raw_tokens = re.findall(r"[a-z0-9]+", norm)
    terms = [t for t in raw_tokens if len(t) >= 2 and t not in _STOPWORDS]
    # Benzersiz sırayı koru
    seen: set[str] = set()
    unique: list[str] = []
    for t in terms:
        if t not in seen:
            seen.add(t)
            unique.append(t)
    return unique[:20]


def _extract_article_numbers(query: str) -> set[str]:
    """Sorgudaki 'm. 86', 'madde 142', 'TCK 25' gibi madde numaralarını yakalar."""
    found: set[str] = set()
    for m in re.finditer(r"(?:madde|m\.|md\.|tck|cmk|hmk|tbk|tmk|iik|ttk)\s*(\d{1,4})\b", turkish_normalize(query)):
        found.add(m.group(1))
    return found


def retrieve_dual_rag_context(
    db: Session,
    user: User,
    query: str,
    include_petitions: bool = True,
    source_categories: list[str] | None = None,
    pinned_doc_ids: list[str] | None = None,
    max_chunks: int = 8,
    max_total_chars: int = 14000,
) -> list[RetrievedContextItem]:
    """
    Ofis Dilekçe Arşivi ve Hukuki Kaynak Kütüphanesi (TCK, CMK, Doktrin, Makale, Emsal)
    üzerinden gizlilik yetkisine saygılı, madde ve sayfa atıflı bağlam parçaları getirir.
    """
    source_cats = [c.lower() for c in (source_categories or []) if c]
    pinned_set = set(pinned_doc_ids or [])

    if not include_petitions and not source_cats and not pinned_set:
        return []

    stmt = select(Document)
    # Gizli dosya erişim kontrolü
    if user.role != "admin":
        allowed_conf = select(DocumentPermission.document_id).where(DocumentPermission.user_id == user.id)
        stmt = stmt.where(
            or_(
                Document.is_confidential.is_(False),
                Document.created_by == user.id,
                Document.id.in_(allowed_conf),
            )
        )

    scope_filters = []
    if include_petitions:
        scope_filters.append(Document.library_type == "petition")
    if source_cats:
        scope_filters.append(
            (Document.library_type == "source") & (Document.source_category.in_(source_cats))
        )
    if pinned_set:
        scope_filters.append(Document.id.in_(pinned_set))

    stmt = stmt.where(or_(*scope_filters))
    candidate_docs = list(db.execute(stmt).scalars().all())

    terms = _extract_query_terms(query)
    article_nums = _extract_article_numbers(query)

    scored: list[tuple[float, Document, DocumentChunk]] = []
    if candidate_docs:
        doc_map = {d.id: d for d in candidate_docs}
        chunks = list(
            db.execute(select(DocumentChunk).where(DocumentChunk.document_id.in_(list(doc_map.keys())))).scalars().all()
        )
        for ch in chunks:
            doc = doc_map.get(ch.document_id)
            if not doc:
                continue

            score = 0.0
            norm_ch = ch.normalized_content or turkish_normalize(ch.content)
            norm_title = doc.normalized_title or turkish_normalize(doc.title)
            norm_art = turkish_normalize(ch.article_ref or "")

            if doc.id in pinned_set:
                score += 6.0

            # Tam madde numarası eşleşmesi (ör. "TCK 86" -> "Madde 86")
            for anum in article_nums:
                if re.search(rf"\bmadde\s*{re.escape(anum)}\b", norm_art) or re.search(rf"\bmadde\s*{re.escape(anum)}\b", norm_ch[:120]):
                    score += 12.0

            matched_terms = 0
            for t in terms:
                if t in norm_ch:
                    matched_terms += 1
                    freq = min(norm_ch.count(t), 4)
                    score += 1.5 + (freq - 1) * 0.4
                if t in norm_title:
                    score += 2.0

            if terms and matched_terms > 1:
                score += matched_terms * 0.6

            if score > 0 or doc.id in pinned_set:
                scored.append((score, doc, ch))

    scored.sort(key=lambda x: x[0], reverse=True)

    # Aynı belgeden en fazla 3 parça alarak çeşitliliği koru (sabitlenenler hariç)
    per_doc_count: dict[str, int] = {}
    selected: list[RetrievedContextItem] = []
    total_chars = 0

    for score, doc, ch in scored:
        limit_for_doc = 4 if doc.id in pinned_set else 2
        if per_doc_count.get(doc.id, 0) >= limit_for_doc:
            continue
        if len(selected) >= max_chunks:
            break

        content_trim = ch.content.strip()[:2200]
        if total_chars + len(content_trim) > max_total_chars and selected:
            continue

        per_doc_count[doc.id] = per_doc_count.get(doc.id, 0) + 1
        total_chars += len(content_trim)

        loc_parts = []
        if ch.article_ref:
            loc_parts.append(ch.article_ref)
        if ch.page_number:
            loc_parts.append(f"Sayfa {ch.page_number}")
        if not loc_parts and ch.heading:
            loc_parts.append(ch.heading[:60])
        location_ref = " · ".join(loc_parts) or "Bölüm"

        prefix = "DİLEKÇE" if doc.library_type == "petition" else "KAYNAK"
        ref_tag = f"[{prefix}-{len(selected) + 1}]"

        selected.append(
            RetrievedContextItem(
                ref_tag=ref_tag,
                doc_id=doc.id,
                title=doc.title,
                library_type=doc.library_type,
                source_category=doc.source_category,
                law_branch=doc.law_branch,
                location_ref=location_ref,
                excerpt=content_trim,
                score=round(score, 2),
            )
        )

    # Doğrulanmış İçtihat Havuzu (Precedent tablosu) entegrasyonu
    if "ictihat" in source_cats and len(selected) < max_chunks + 2:
        precs = list(db.execute(select(Precedent).where(Precedent.is_verified.is_(True))).scalars().all())
        p_scored: list[tuple[float, Precedent]] = []
        for p in precs:
            sc = 0.0
            for t in terms:
                if t in p.normalized_text:
                    sc += 2.0
            if sc > 0:
                p_scored.append((sc, p))
        p_scored.sort(key=lambda x: x[0], reverse=True)
        for sc, p in p_scored[:2]:
            loc = f"E. {p.esas_no or '-'}, K. {p.karar_no or '-'}"
            if p.karar_tarihi:
                loc += f", T. {p.karar_tarihi}"
            selected.append(
                RetrievedContextItem(
                    ref_tag=f"[EMSAL-{len(selected) + 1}]",
                    doc_id=p.id,
                    title=f"{p.court_type} {p.chamber}".strip(),
                    library_type="precedent",
                    source_category="ictihat",
                    law_branch=p.law_branch,
                    location_ref=loc,
                    excerpt=p.full_text.strip()[:2000],
                    score=round(sc, 2),
                )
            )

    return selected


def build_rag_system_prompt(context_items: list[RetrievedContextItem], current_draft_excerpt: str = "") -> str:
    base = (
        "Sen AtaHukuk Hukuk Bürosu için çalışan kıdemli bir Türk Hukuku dilekçe ve araştırma asistanısın.\n"
        "Görevlerin:\n"
        "1. Aşağıda verilen ofis dilekçeleri ([DİLEKÇE-*]) ve hukuki kaynaklar ([KAYNAK-*]: kanun maddeleri, doktrin kitapları, makaleler, doğrulanmış emsal kararlar) ışığında profesyonel, ikna edici ve resmi Türk hukuk diline tam uyumlu dilekçe taslakları veya hukuki değerlendirmeler üretmek.\n"
        "2. Yararlandığın her ofis dilekçesine, kanun maddesine veya doktrin kitabına metin içinde [KAYNAK-1], [DİLEKÇE-2] veya ilgili madde/sayfa numarasıyla açıkça atıf yapmak.\n"
        "3. SIFIR HALÜSİNASYON KURALI: Aşağıdaki doğrulanmış kaynaklarda metni açıkça bulunmayan hiçbir Yargıtay/Danıştay/AYM Esas ve Karar numarasını ASLA ezberden uydurma. Emsal karar eklenecek bir nokta varsa '[DOĞRULANMIŞ EMSAL KARAR EKLENECEK]' şeklinde işaretle.\n"
        "4. Dilekçe metni yazarken doğrudan UYAP'a aktarılabilecek temiz yapıyı (Mahkeme başlığı, Davacı/Davalı veya Sanık/Müşteki, Konu, Açıklamalar, Hukuki Nedenler, Deliller, Sonuç ve İstem) kullan.\n"
    )

    if context_items:
        ctx_lines = ["\n=== OFİS ARŞİVİ VE KAYNAK KÜTÜPHANESİNDEN GETİRİLEN İLGİLİ BÖLÜMLER ==="]
        for item in context_items:
            kind_tr = "Ofis Dilekçesi" if item.library_type == "petition" else f"Hukuki Kaynak ({item.source_category or 'genel'})"
            ctx_lines.append(
                f"\n{item.ref_tag} {item.title} | Tür: {kind_tr} | Konum: {item.location_ref}\n"
                f"---\n{item.excerpt}\n---"
            )
        base += "\n".join(ctx_lines)
    else:
        base += "\n(Not: Bu sorgu için arşivden eşleşen ek belge seçilmedi; genel Türk hukuku bilginle yanıtla ancak asla uydurma Esas/Karar numarası yazma.)"

    if current_draft_excerpt.strip():
        base += (
            "\n\n=== AVUKATIN EDİTÖRDEKİ MEVCUT DİLEKÇE METNİ ===\n"
            + current_draft_excerpt.strip()[:8000]
        )

    return base
