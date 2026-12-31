from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.audit import log_audit
from app.deps import get_current_user, get_db
from app.models import User
from app.services.rag_service import build_rag_system_prompt, retrieve_dual_rag_context

router = APIRouter(prefix="/api/bridge", tags=["bridge"])

TASK_PRESET_INSTRUCTIONS: dict[str, str] = {
    "draft": (
        "GÖREV: Aşağıdaki olay özeti, ofisimizin geçmiş benzer dilekçeleri ve seçili kanun/doktrin kaynakları "
        "doğrultusunda doğrudan UYAP'a aktarılabilecek eksiksiz, resmi, açık, net ve müvekkilin lehine kurgulanmış "
        "bir dilekçe taslağı yaz."
    ),
    "appeal": (
        "GÖREV: Paylaşılan ilk derece / BAM kararındaki usul ve esas hatalarını, tanık/rapor çelişkilerini, "
        "hatalı kusur ve tazminat/nafaka/ceza değerlendirmelerini tek tek tespit ederek müvekkil lehine güçlü "
        "bir İSTİNAF / TEMYİZ dilekçesi hazırla."
    ),
    "strengthen": (
        "GÖREV: Editördeki mevcut dilekçe metnini yüklediğimiz mevzuat maddeleri, doktrin görüşleri ve geçmiş ofis "
        "argümanlarıyla müvekkil lehine güçlendir; eksik hukuki gerekçeleri tamamla ve atıfları madde/sayfa numarasıyla belirt."
    ),
    "counter": (
        "GÖREV: Aşağıda paylaşılan karşı taraf iddialarını madde madde çürüt; ofis arşivimizdeki benzer savunmaları "
        "ve seçili mevzuat/doktrin kaynaklarını kullanarak müvekkil lehine keskin, net ve ikna edici bir cevap/savunma bölümü hazırla."
    ),
    "review": (
        "GÖREV: Mevcut dilekçe metnini usul kuralları (HMK/CMK/İYUK), görev-yetki, zamanaşımı, hukuk dili/üslup ve "
        "Sonuç-İstem bütünlüğü açısından denetle; müvekkil lehine düzeltilmiş nihai metni ver."
    ),
}


class BridgeCompileRequest(BaseModel):
    instruction: str = Field(min_length=2, max_length=250000)
    task_preset: str = Field(default="draft")
    draft_content: str = ""
    client_role: str = Field(default="", max_length=120)
    law_branch: str = Field(default="", max_length=80)
    include_petitions: bool = True
    source_categories: list[str] = Field(default_factory=lambda: ["mevzuat", "doktrin", "makale", "ictihat"])
    pinned_doc_ids: list[str] = Field(default_factory=list)


@router.post("/compile-prompt")
def compile_bridge_prompt(
    payload: BridgeCompileRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Ofis Dilekçe Arşivi ve Kaynak Kütüphanesini (TCK, CMK, Doktrin, Makale, Emsal) tarar
    ve Gemini Pro / Antigravity'ye tek tıkla yapıştırılacak hazır hukuk paketini üretir.
    """
    rag_query = f"{payload.instruction[:2500]}\n{payload.draft_content[:500]}"
    context_items = retrieve_dual_rag_context(
        db=db,
        user=current_user,
        query=rag_query,
        include_petitions=payload.include_petitions,
        source_categories=payload.source_categories,
        pinned_doc_ids=payload.pinned_doc_ids,
        max_chunks=8,
    )

    system_block = build_rag_system_prompt(context_items, payload.draft_content)
    preset_line = TASK_PRESET_INSTRUCTIONS.get(payload.task_preset, TASK_PRESET_INSTRUCTIONS["draft"])
    role_line = payload.client_role.strip() or "Müvekkil"
    branch_line = payload.law_branch.strip() or "İlgili Hukuk Dalı"

    sections = [
        "=== ATAHUKUK — HAZIR PRO KÖPRÜ HUKUKİ ÇALIŞMA PAKETİ (EKSTRA EKLEME GEREKTİRMEZ) ===",
        "ROLÜN: Türkiye Cumhuriyeti yargı uygulamasına, Yargıtay/BAM/Danıştay içtihatlarına ve usul hukukuna "
        "tam hakim kıdemli bir Türk avukatısın.",
        f"TARAF KONUMU VE HUKUK DALI: Müvekkil Sıfatı: {role_line} | Hukuk Dalı: {branch_line}",
        "\n=== ZORUNLU HUKUKİ ÜSLUP, STRATEJİ VE DOĞRULUK KURALLARI ===",
        f"1. MÜVEKKİL LEHİNE STRATEJİ: Tüm analiz, hukuki nitelendirme ve argümanları yalnızca ve kesinlikle '{role_line}' "
        "lehine kurgula. Karşı tarafın ve (varsa) mahkeme kararının çelişkilerini, ispat yükü hatalarını ve usul/esas "
        "eksikliklerini somut olgularla çürüt.",
        "2. AÇIK, NET VE RESMİ HUKUK DİLİ: Gereksiz tekrardan kaçınan, duru, anlaşılır, saygılı ama kararlı bir Türk yargı "
        "dili kullan. Soyut kalıp cümleler yerine doğrudan olaydaki tarih, tanık, rapor, belge ve kanun maddelerine bağla.",
        "3. SIFIR UYDURMA ATIF: Aşağıdaki kaynaklarda veya paylaşılan metinde açıkça yer almayan hiçbir Yargıtay/BAM/Danıştay "
        "Esas veya Karar numarasını ASLA uydurma; yalnızca doğrulanmış karar numaralarına atıf yap.",
        "4. DOĞRUDAN KULLANIMA HAZIR ÇIKTI: Ekstra soru sormadan ve kullanıcıdan ek düzenleme istemeden doğrudan "
        "UYAP Doküman Editörü'ne yapıştırılabilecek eksiksiz metin üret (Başlık → Taraflar → Konu → Açıklamalar ve "
        "Hukuki Değerlendirme → Emsal/Mevzuat Dayanakları → Hukuki Nedenler & Deliller → Net Sonuç ve İstem).",
        "\n" + system_block,
        f"\n=== SEÇİLİ GÖREV ===\n{preset_line}",
        f"\n=== OLAY / KARAR / TALİMAT METNİ ===\n{payload.instruction}",
    ]

    compiled_prompt = "\n".join(sections)

    log_audit(
        db,
        action="BRIDGE_COMPILE",
        user=current_user,
        target_type="bridge",
        request=request,
        details={
            "task_preset": payload.task_preset,
            "citations_count": len(context_items),
            "prompt_chars": len(compiled_prompt),
        },
    )

    return {
        "compiled_prompt": compiled_prompt,
        "char_count": len(compiled_prompt),
        "estimated_tokens": max(1, len(compiled_prompt) // 4),
        "citations": [
            {
                "ref_tag": c.ref_tag,
                "doc_id": c.doc_id,
                "title": c.title,
                "library_type": c.library_type,
                "source_category": c.source_category,
                "law_branch": c.law_branch,
                "location_ref": c.location_ref,
                "excerpt": c.excerpt[:380] + ("..." if len(c.excerpt) > 380 else ""),
                "score": c.score,
            }
            for c in context_items
        ],
    }
