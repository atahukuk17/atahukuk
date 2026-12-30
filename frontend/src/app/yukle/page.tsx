"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ClipboardPaste, FileWarning, FolderOpen, FolderPlus, Lock, ScanText, UploadCloud, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, DocumentSummary, formatBytes } from "@/lib/api";
import { extractFilesFromDataTransfer, filterSupportedFiles, mergeUniqueFiles } from "@/lib/folderUpload";

export default function UploadPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [inputMode, setInputMode] = useState<"file" | "paste">("file");

  const [files, setFiles] = useState<File[]>([]);
  const [scanNotice, setScanNotice] = useState("");
  const [pastedText, setPastedText] = useState("");
  const [libraryType, setLibraryType] = useState<"petition" | "source">("petition");
  const [title, setTitle] = useState("");
  const [lawBranch, setLawBranch] = useState("");
  const [docSubtype, setDocSubtype] = useState("");
  const [courtName, setCourtName] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [sourceCategory, setSourceCategory] = useState("mevzuat");
  const [sourceAuthor, setSourceAuthor] = useState("");
  const [tags, setTags] = useState("");
  const [isConfidential, setIsConfidential] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; currentFile: string } | null>(null);
  const [uploaded, setUploaded] = useState<DocumentSummary[]>([]);
  const [errors, setErrors] = useState<{ filename: string; error: string }[]>([]);
  const [dragOver, setDragOver] = useState(false);

  function addFiles(incoming: FileList | null) {
    if (!incoming) return;
    const { accepted, skippedCount, folderCount } = filterSupportedFiles(incoming);
    if (accepted.length > 0) {
      setFiles((prev) => mergeUniqueFiles(prev, accepted));
    }
    if (folderCount > 0 || skippedCount > 0) {
      setScanNotice(
        `${folderCount > 0 ? `${folderCount} klasörden ` : ""}${accepted.length} desteklenen belge kuyruğa eklendi` +
          (skippedCount > 0 ? ` (${skippedCount} desteklenmeyen/sistem dosyası atlandı).` : ".")
      );
    }
  }

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const { accepted, skippedCount, folderCount } = await extractFilesFromDataTransfer(e.dataTransfer);
    if (accepted.length > 0) {
      setFiles((prev) => mergeUniqueFiles(prev, accepted));
    }
    setScanNotice(
      `${folderCount > 0 ? `${folderCount} klasörden ` : ""}${accepted.length} desteklenen belge kuyruğa eklendi` +
        (skippedCount > 0 ? ` (${skippedCount} desteklenmeyen dosya atlandı).` : ".")
    );
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    setUploaded([]);
    setErrors([]);

    if (inputMode === "paste") {
      if (!title.trim()) {
        setErrors([{ filename: "Başlık", error: "Metin yapıştırırken lütfen bir başlık girin." }]);
        return;
      }
      if (pastedText.trim().length < 5) {
        setErrors([{ filename: "İçerik", error: "Lütfen kopyaladığınız metni yapıştırın." }]);
        return;
      }
      setUploading(true);
      try {
        const res = await apiFetch<{ document: DocumentSummary; is_duplicate: boolean }>("/api/documents/create-text", {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            content: pastedText,
            library_type: libraryType,
            law_branch: lawBranch.trim(),
            doc_subtype: docSubtype.trim(),
            court_name: courtName.trim(),
            case_number: caseNumber.trim(),
            source_author: sourceAuthor.trim(),
            source_category: libraryType === "source" ? sourceCategory : "",
            is_confidential: isConfidential,
            tags: tags.split(",").map((s) => s.trim()).filter(Boolean),
          }),
        });
        setUploaded([{ ...res.document, is_duplicate: res.is_duplicate }]);
        setPastedText("");
        setTitle("");
      } catch (err: any) {
        setErrors([{ filename: "Metin Kayıt", error: err.message || "Kayıt hatası" }]);
      } finally {
        setUploading(false);
      }
      return;
    }

    if (files.length === 0) return;
    setUploading(true);
    const totalCount = files.length;
    const allUploaded: DocumentSummary[] = [];
    const allErrors: { filename: string; error: string }[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setProgress({ current: i + 1, total: totalCount, currentFile: f.name });
        const fd = new FormData();
        fd.append("files", f);
        fd.append("library_type", libraryType);
        if (files.length === 1 && title.trim()) fd.append("title", title.trim());
        if (lawBranch.trim()) fd.append("law_branch", lawBranch.trim());
        if (docSubtype.trim()) fd.append("doc_subtype", docSubtype.trim());
        if (courtName.trim()) fd.append("court_name", courtName.trim());
        if (caseNumber.trim()) fd.append("case_number", caseNumber.trim());
        if (libraryType === "source") {
          fd.append("source_category", sourceCategory);
          if (sourceAuthor.trim()) fd.append("source_author", sourceAuthor.trim());
        }
        if (tags.trim()) fd.append("tags", tags.trim());
        fd.append("is_confidential", String(isConfidential));

        try {
          const res = await apiFetch<{ uploaded: DocumentSummary[]; errors: { filename: string; error: string }[] }>(
            "/api/documents/upload",
            { method: "POST", body: fd }
          );
          if (res.uploaded?.length) allUploaded.push(...res.uploaded);
          if (res.errors?.length) allErrors.push(...res.errors);
        } catch (err: any) {
          allErrors.push({ filename: f.name, error: err.message || "Yükleme hatası" });
        }
        setUploaded([...allUploaded]);
        setErrors([...allErrors]);
      }

      if (allUploaded.length > 0) {
        setFiles([]);
        setTitle("");
      }
    } finally {
      setUploading(false);
      setProgress(null);
    }
  }

  return (
    <AppShell>
      <div className="p-6 max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <UploadCloud className="w-5 h-5 text-[#c59b49]" />
            Belge Yükleme, Metin Ekleme & Türkçe OCR Merkezi
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Bilgisayarınızdan dosya seçebilir, sürükleyip bırakabilir veya kanun/makale/dilekçe metnini doğrudan kopyalayıp yapıştırabilirsiniz.
          </p>
        </div>

        <form onSubmit={handleUpload} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-xs">
          {/* Hedef Kütüphane */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setLibraryType("petition")}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                libraryType === "petition"
                  ? "bg-[#0b1628] text-white border-[#0b1628]"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <div className="text-sm font-bold">Ofis Dilekçe Arşivi</div>
              <div className={`text-xs mt-0.5 ${libraryType === "petition" ? "text-slate-300" : "text-slate-500"}`}>
                Dava, cevap, istinaf, temyiz, şikayet dilekçeleri
              </div>
            </button>
            <button
              type="button"
              onClick={() => setLibraryType("source")}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                libraryType === "source"
                  ? "bg-[#0b1628] text-white border-[#0b1628]"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <div className="text-sm font-bold">Hukuki Kaynak Kütüphanesi</div>
              <div className={`text-xs mt-0.5 ${libraryType === "source" ? "text-slate-300" : "text-slate-500"}`}>
                TCK, CMK, HMK kanunları, doktrin kitapları, makaleler
              </div>
            </button>
          </div>

          {/* Yükleme Yöntemi Sekmeleri */}
          <div className="flex gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setInputMode("file")}
              className={`flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                inputMode === "file" ? "bg-white text-[#0b1628] shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FolderOpen className="w-4 h-4 text-[#c59b49]" />
              Bilgisayardan Dosya Seç / Sürükle
            </button>
            <button
              type="button"
              onClick={() => setInputMode("paste")}
              className={`flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                inputMode === "paste" ? "bg-white text-[#0b1628] shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ClipboardPaste className="w-4 h-4 text-[#c59b49]" />
              Metin Kopyala & Yapıştır
            </button>
          </div>

          {inputMode === "file" ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".udf,.tif,.tiff,.pdf,.docx,.rtf,.txt,.md,.png,.jpg,.jpeg,.bmp,.webp"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
                className="hidden"
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: "", directory: "" } as any)}
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
                className="hidden"
              />
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-2xl p-8 text-center transition-colors ${
                  dragOver ? "border-[#c59b49] bg-amber-50/40" : "border-slate-300 bg-slate-50/70"
                }`}
              >
                <UploadCloud className="w-10 h-10 text-slate-400 mx-auto mb-2" />
                <div className="text-sm font-semibold text-slate-800">
                  Dosya veya birden fazla klasörü sürükleyip bırakın ya da aşağıdan seçin
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Seçtiğiniz veya sürüklediğiniz klasörlerin içindeki tüm `.udf`, `.tif`, `.pdf`, `.docx`, `.txt`, `.rtf` belgeleri alt klasörleriyle birlikte taranır
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 mt-4">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0b1628] text-white text-xs font-semibold cursor-pointer hover:bg-[#13233d]"
                  >
                    <FolderOpen className="w-4 h-4 text-[#c59b49]" />
                    Bilgisayardan Dosya Seç
                  </button>
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#0b1628] text-xs font-semibold cursor-pointer"
                  >
                    <FolderPlus className="w-4 h-4 text-[#9a7224]" />
                    Klasör Ekle (Çoklu Klasör Destekli)
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 mt-2.5">
                  İpucu: Birden fazla klasör için <strong>Klasör Ekle</strong> butonuna art arda basabilir veya tüm klasörleri birden bu alana sürükleyebilirsiniz.
                </p>
              </div>

              {scanNotice && (
                <div className="px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700 font-medium">
                  {scanNotice}
                </div>
              )}

              {files.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span>{files.length} belge yüklenmeye hazır:</span>
                    <button
                      type="button"
                      onClick={() => {
                        setFiles([]);
                        setScanNotice("");
                      }}
                      className="text-red-600 hover:underline cursor-pointer"
                    >
                      Kuyruğu Temizle
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {files.map((f, idx) => (
                      <div key={`${(f as any).webkitRelativePath || f.name}-${idx}`} className="flex items-center justify-between px-3.5 py-2 text-xs gap-2">
                        <span className="font-medium text-slate-800 truncate" title={(f as any).webkitRelativePath || f.name}>
                          {(f as any).webkitRelativePath || f.name}
                        </span>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-slate-400">{formatBytes(f.size)}</span>
                          <button
                            type="button"
                            onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Kopyalanan Metin (Ctrl+V ile yapıştırın)
                </label>
                <span className="text-[11px] text-slate-500">
                  {pastedText.length.toLocaleString("tr-TR")} karakter
                </span>
              </div>
              <textarea
                rows={12}
                required
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Kanun maddelerini, doktrin kitap bölümünü, makaleyi veya dilekçe metnini buraya yapıştırın..."
                className="w-full p-4 rounded-xl border border-slate-300 text-sm font-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />
            </div>
          )}

          {/* Üst Veriler */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100">
            {(inputMode === "paste" || files.length <= 1) && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Başlık {inputMode === "paste" ? "(Zorunlu)" : "(Boş bırakılırsa dosya adı)"}
                </label>
                <input
                  required={inputMode === "paste"}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ör. 5237 Sayılı Türk Ceza Kanunu"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Hukuk Dalı (Boşsa içerikten otomatik tespit edilir)
              </label>
              <input
                value={lawBranch}
                onChange={(e) => setLawBranch(e.target.value)}
                placeholder="Ceza Hukuku, İş Hukuku, Aile Hukuku..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            {libraryType === "source" ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Kaynak Kategorisi</label>
                  <select
                    value={sourceCategory}
                    onChange={(e) => setSourceCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="mevzuat">Mevzuat / Kanun (Madde bazlı parçalanır)</option>
                    <option value="doktrin">Doktrin / Kitap / Şerh (Sayfa bazlı parçalanır)</option>
                    <option value="makale">Akademik Makale</option>
                    <option value="ictihat">Doğrulanmış Emsal Karar</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Yazar / Kurum</label>
                  <input
                    value={sourceAuthor}
                    onChange={(e) => setSourceAuthor(e.target.value)}
                    placeholder="Ör. 5237 Sayılı TCK / Prof. Dr. ..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Dilekçe Türü (Opsiyonel)</label>
                  <input
                    value={docSubtype}
                    onChange={(e) => setDocSubtype(e.target.value)}
                    placeholder="Dava, Cevap, İstinaf, Savunma..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Mahkeme & Esas No (Opsiyonel)</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={courtName}
                      onChange={(e) => setCourtName(e.target.value)}
                      placeholder="Mahkeme"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                    <input
                      value={caseNumber}
                      onChange={(e) => setCaseNumber(e.target.value)}
                      placeholder="2026/123 E."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                </div>
              </>
            )}

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Etiketler (virgülle ayırın)</label>
              <input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="tck, meşru müdafaa, tutukluluğa itiraz"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isConfidential}
                onChange={(e) => setIsConfidential(e.target.checked)}
              />
              <Lock className="w-3.5 h-3.5 text-amber-600" />
              Gizli dosya (yalnızca Yönetici ve yetkili avukatlar görebilir)
            </label>

            <button
              type="submit"
              disabled={uploading || (inputMode === "file" && files.length === 0)}
              className="px-6 py-2.5 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer flex items-center gap-2"
            >
              {inputMode === "file" ? (
                <UploadCloud className="w-4 h-4 text-[#c59b49]" />
              ) : (
                <ClipboardPaste className="w-4 h-4 text-[#c59b49]" />
              )}
              {uploading
                ? progress
                  ? `İşleniyor (${progress.current}/${progress.total})...`
                  : "Şifreleniyor & İşleniyor..."
                : inputMode === "file"
                ? `Şifreli Kasaya Yükle (${files.length})`
                : "Yapıştırılan Metni Kaydet"}
            </button>
          </div>

          {progress && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                <span className="truncate">
                  İşleniyor ({progress.current} / {progress.total}): {progress.currentFile}
                </span>
                <span>{Math.round((progress.current / progress.total) * 100)}%</span>
              </div>
              <div className="w-full h-2 bg-blue-200/70 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0b1628] transition-all duration-300"
                  style={{ width: `${Math.round((progress.current / progress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </form>

        {/* Sonuçlar */}
        {uploaded.length > 0 && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 space-y-2.5">
            <div className="text-sm font-bold text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" /> {uploaded.length} belge başarıyla işlendi
            </div>
            <div className="space-y-1.5">
              {uploaded.map((doc) => (
                <div key={doc.id} className="flex items-center justify-between bg-white px-3.5 py-2.5 rounded-xl border border-emerald-200/70 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-slate-900 truncate">{doc.title}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">{doc.law_branch}</span>
                    {doc.ocr_used && (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 inline-flex items-center gap-1">
                        <ScanText className="w-3 h-3" /> OCR ({doc.page_count} sayfa)
                      </span>
                    )}
                    {doc.is_duplicate && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800">Arşivde zaten mevcut</span>
                    )}
                  </div>
                  <Link
                    href={`${doc.library_type === "source" ? "/kaynaklar" : "/dilekceler"}?doc=${doc.id}`}
                    className="font-semibold text-[#0b1628] hover:underline shrink-0 ml-3"
                  >
                    Belgeyi Aç →
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}

        {errors.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-5 space-y-2">
            <div className="text-sm font-bold text-red-900 flex items-center gap-2">
              <FileWarning className="w-4 h-4" /> Bazı kayıtlar işlenemedi
            </div>
            {errors.map((e, idx) => (
              <div key={idx} className="text-xs text-red-700">
                <strong>{e.filename}:</strong> {e.error}
              </div>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
