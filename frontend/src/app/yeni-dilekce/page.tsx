"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileCheck2, FilePlus2, Save } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, downloadFile } from "@/lib/api";

const DEFAULT_TEMPLATE = `İSTANBUL NÖBETÇİ ASLİYE HUKUK MAHKEMESİ SAYIN HAKİMLİĞİNE

DAVACI          : [Müvekkil Adı Soyadı] (T.C. Kimlik No: [XXXXXXXXXXX])
                  [Adres]
VEKİLİ          : Av. [Avukat Adı Soyadı] - AtaHukuk
DAVALI          : [Karşı Taraf Adı Soyadı / Ünvanı]
                  [Adres]

KONU            : [Talep konusunun kısa özeti] hakkındadır.

AÇIKLAMALAR     :
1. [Olayların kronolojik özeti ve müvekkil açısından hukuki değerlendirme...]

2. [İlgili mevzuat ve yüksek yargı kararları doğrultusundaki gerekçeler...]

HUKUKİ NEDENLER : HMK, TBK, TMK ve ilgili sair yasal mevzuat.

HUKUKİ DELİLLER : Nüfus kayıtları, sözleşme örnekleri, tanık beyanları, bilirkişi incelemesi, yemin ve her türlü yasal delil.

SONUÇ VE İSTEM  : Yukarıda arz ve izah olunan nedenlerle;
1. Haklı davamızın KABULÜNE,
2. Yargılama giderleri ile vekalet ücretinin karşı tarafa yükletilmesine karar verilmesini vekaleten saygıyla arz ve talep ederiz.

                                                        Davacı Vekili
                                                  Av. [Avukat Adı Soyadı]
`;

export default function YeniDilekcePage() {
  const router = useRouter();
  const [title, setTitle] = useState("Yeni Dilekçe Taslağı");
  const [lawBranch, setLawBranch] = useState("Genel");
  const [docSubtype, setDocSubtype] = useState("Dava Dilekçesi");
  const [courtName, setCourtName] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [tags, setTags] = useState("");
  const [content, setContent] = useState(DEFAULT_TEMPLATE);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function handleSaveToVault() {
    setSaving(true);
    setMessage("");
    try {
      const res = await apiFetch<{ document: { id: string } }>("/api/documents/create-text", {
        method: "POST",
        body: JSON.stringify({
          title,
          content,
          library_type: "petition",
          law_branch: lawBranch,
          doc_subtype: docSubtype,
          court_name: courtName,
          case_number: caseNumber,
          tags: tags.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setMessage("Dilekçe .udf olarak şifreli arşive kaydedildi ve aramaya eklendi.");
      setTimeout(() => router.push(`/dilekceler?doc=${res.document.id}`), 900);
    } catch (err: any) {
      setMessage(err.message || "Kaydetme başarısız.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-5xl mx-auto space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <FilePlus2 className="w-5 h-5 text-[#c59b49]" />
              Yeni Dilekçe Editörü & UYAP .UDF Çıktısı
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Metni hazırlayın, tek tıkla <strong>UYAP Doküman Editörü uyumlu .udf</strong> veya .docx olarak indirin ya da doğrudan şifreli ofis arşivine kaydedin.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => downloadFile("/api/documents/export-udf", `${title}.udf`, "POST", { title, content })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-semibold cursor-pointer"
            >
              <FileCheck2 className="w-4 h-4 text-[#c59b49]" />
              UYAP .UDF Olarak İndir
            </button>
            <button
              onClick={() => downloadFile("/api/documents/export-docx", `${title}.docx`, "POST", { title, content })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              .DOCX İndir
            </button>
            <button
              onClick={handleSaveToVault}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#c59b49] hover:bg-[#b58c3c] text-[#0b1628] text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? "Kaydediliyor..." : "Arşive Kaydet (.UDF)"}
            </button>
          </div>
        </div>

        {message && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
            {message}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Dilekçe Başlığı</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm font-medium"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Hukuk Dalı</label>
              <select
                value={lawBranch}
                onChange={(e) => setLawBranch(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option>Genel</option>
                <option>Ceza Hukuku</option>
                <option>İş Hukuku</option>
                <option>Aile Hukuku</option>
                <option>Ticaret Hukuku</option>
                <option>İcra ve İflas Hukuku</option>
                <option>İdare Hukuku</option>
                <option>Gayrimenkul / Kira Hukuku</option>
                <option>Borçlar / Tazminat Hukuku</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Dilekçe Türü</label>
              <input
                value={docSubtype}
                onChange={(e) => setDocSubtype(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mahkeme</label>
              <input
                value={courtName}
                onChange={(e) => setCourtName(e.target.value)}
                placeholder="Ör. İstanbul 3. Ağır Ceza Mahkemesi"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Esas No / Etiketler</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={caseNumber}
                  onChange={(e) => setCaseNumber(e.target.value)}
                  placeholder="2026/45 E."
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
                <input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="etiket1, etiket2"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              Dilekçe Metni (Times New Roman 12pt UYAP .UDF biçimiyle dışa aktarılır)
            </label>
            <textarea
              rows={22}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full p-5 rounded-xl border border-slate-300 font-serif text-[15px] leading-7 text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
            />
          </div>
        </div>
      </div>
    </AppShell>
  );
}
