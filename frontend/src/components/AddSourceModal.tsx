"use client";

import React, { useRef, useState } from "react";
import { ClipboardPaste, FolderOpen, FolderPlus, UploadCloud, X } from "lucide-react";
import { apiFetch, DocumentSummary, formatBytes } from "@/lib/api";
import { extractFilesFromDataTransfer, filterSupportedFiles, mergeUniqueFiles } from "@/lib/folderUpload";

interface Props {
  open: boolean;
  onClose: () => void;
  onAdded: (firstDocId?: string) => void;
}

export function AddSourceModal({ open, onClose, onAdded }: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [inputMode, setInputMode] = useState<"file" | "paste">("file");

  const [files, setFiles] = useState<File[]>([]);
  const [scanNotice, setScanNotice] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const [title, setTitle] = useState("");
  const [sourceCategory, setSourceCategory] = useState("mevzuat");
  const [sourceAuthor, setSourceAuthor] = useState("");
  const [lawBranch, setLawBranch] = useState("");
  const [tags, setTags] = useState("");
  const [pastedText, setPastedText] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState("");

  if (!open) return null;

  function resetForm() {
    setFiles([]);
    setScanNotice("");
    setTitle("");
    setSourceAuthor("");
    setLawBranch("");
    setTags("");
    setPastedText("");
    setError("");
  }

  function appendPickedFiles(incoming: FileList | null) {
    if (!incoming) return;
    const { accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount } = filterSupportedFiles(incoming);
    const { files: merged, duplicateInBatch } = mergeUniqueFiles(files, accepted);
    setFiles(merged);
    if (folderCount > 0 || skippedCount > 0 || duplicateInBatch > 0) {
      const parts = [
        `${folderCount > 0 ? `${folderCount} klasörden ` : ""}${accepted.length - duplicateInBatch} belge eklendi`,
      ];
      if (skippedJpegCount > 0) parts.push(`${skippedJpegCount} görsel dosyası ayıklandı`);
      if (skippedTooLargeCount > 0) parts.push(`${skippedTooLargeCount} adet 10 MB üstü dosya atlandı`);
      if (duplicateInBatch > 0) parts.push(`${duplicateInBatch} aynı adlı mükerrer elendi`);
      const otherSkipped = Math.max(0, skippedCount - skippedJpegCount - skippedTooLargeCount);
      if (otherSkipped > 0) parts.push(`${otherSkipped} desteklenmeyen dosya atlandı`);
      setScanNotice(parts.join(" · ") + ".");
    }
  }

  async function handleModalDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const { accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount } = await extractFilesFromDataTransfer(e.dataTransfer);
    const { files: merged, duplicateInBatch } = mergeUniqueFiles(files, accepted);
    setFiles(merged);
    const parts = [
      `${folderCount > 0 ? `${folderCount} klasörden ` : ""}${accepted.length - duplicateInBatch} belge eklendi`,
    ];
    if (skippedJpegCount > 0) parts.push(`${skippedJpegCount} görsel dosyası ayıklandı`);
    if (skippedTooLargeCount > 0) parts.push(`${skippedTooLargeCount} adet 10 MB üstü dosya atlandı`);
    if (duplicateInBatch > 0) parts.push(`${duplicateInBatch} aynı adlı mükerrer elendi`);
    const otherSkipped = Math.max(0, skippedCount - skippedJpegCount - skippedTooLargeCount);
    if (otherSkipped > 0) parts.push(`${otherSkipped} desteklenmeyen dosya atlandı`);
    setScanNotice(parts.join(" · ") + ".");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (inputMode === "file") {
      if (files.length === 0) {
        setError("Lütfen bilgisayarınızdan en az bir dosya seçin veya sürükleyip bırakın.");
        return;
      }
      setSubmitting(true);
      try {
        let firstId: string | undefined;
        const errs: string[] = [];
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          setProgressText(`(${i + 1}/${files.length}) ${f.name} işleniyor...`);
          const fd = new FormData();
          fd.append("files", f);
          fd.append("library_type", "source");
          fd.append("source_category", sourceCategory);
          if (files.length === 1 && title.trim()) fd.append("title", title.trim());
          if (sourceAuthor.trim()) fd.append("source_author", sourceAuthor.trim());
          if (lawBranch.trim()) fd.append("law_branch", lawBranch.trim());
          if (tags.trim()) fd.append("tags", tags.trim());

          try {
            const res = await apiFetch<{ uploaded: DocumentSummary[]; errors: { filename: string; error: string }[] }>(
              "/api/documents/upload",
              { method: "POST", body: fd }
            );
            if (!firstId && res.uploaded?.[0]?.id) firstId = res.uploaded[0].id;
            if (res.errors?.length) errs.push(...res.errors.map((x) => `${x.filename}: ${x.error}`));
          } catch (e: any) {
            errs.push(`${f.name}: ${e.message || "Hata"}`);
          }
        }
        if (errs.length && !firstId) {
          setError(errs.join(" | "));
          return;
        }
        resetForm();
        onAdded(firstId);
        onClose();
      } catch (err: any) {
        setError(err.message || "Dosya yükleme başarısız.");
      } finally {
        setSubmitting(false);
        setProgressText("");
      }
    } else {
      if (!title.trim()) {
        setError("Lütfen kaynak başlığını girin (ör. 5237 Sayılı Türk Ceza Kanunu).");
        return;
      }
      if (pastedText.trim().length < 10) {
        setError("Lütfen kopyaladığınız kanun, makale veya kitap metnini yapıştırın.");
        return;
      }
      setSubmitting(true);
      try {
        const res = await apiFetch<{ document: DocumentSummary }>("/api/documents/create-text", {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            content: pastedText,
            library_type: "source",
            source_category: sourceCategory,
            source_author: sourceAuthor.trim(),
            law_branch: lawBranch.trim(),
            tags: tags.split(",").map((s) => s.trim()).filter(Boolean),
          }),
        });
        const firstId = res.document?.id;
        resetForm();
        onAdded(firstId);
        onClose();
      } catch (err: any) {
        setError(err.message || "Metin kaydedilemedi.");
      } finally {
        setSubmitting(false);
      }
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Başlık */}
        <div className="px-6 py-4 bg-[#0b1628] text-white flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold">Kaynak Kütüphanesine Yeni Kaynak Ekle</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Bilgisayardan dosya seçin, sürükleyin veya kanun/makale/karar metnini doğrudan yapıştırın
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mod Sekmeleri */}
        <div className="px-6 pt-4 pb-2 bg-slate-50 border-b border-slate-200 flex gap-2">
          <button
            type="button"
            onClick={() => {
              setInputMode("file");
              setError("");
            }}
            className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              inputMode === "file"
                ? "bg-[#0b1628] text-white shadow-xs"
                : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
            }`}
          >
            <FolderOpen className="w-4 h-4 text-[#c59b49]" />
            Bilgisayardan Dosya Seç / Sürükle
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode("paste");
              setError("");
            }}
            className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              inputMode === "paste"
                ? "bg-[#0b1628] text-white shadow-xs"
                : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
            }`}
          >
            <ClipboardPaste className="w-4 h-4 text-[#c59b49]" />
            Metin Kopyala & Yapıştır
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kaynak Kategorisi</label>
              <select
                value={sourceCategory}
                onChange={(e) => setSourceCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="mevzuat">Mevzuat / Kanun (Madde bazlı ayrıştırılır)</option>
                <option value="doktrin">Doktrin / Kitap / Şerh</option>
                <option value="makale">Akademik Makale</option>
                <option value="ictihat">Doğrulanmış Emsal Karar</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kaynak Başlığı {inputMode === "paste" ? "(Zorunlu)" : "(Boşsa dosya adı)"}
              </label>
              <input
                type="text"
                required={inputMode === "paste"}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ör. 5271 Sayılı CMK / Ceza Hukuku Genel Hükümler"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Yazar / Kurum (Opsiyonel)</label>
              <input
                type="text"
                value={sourceAuthor}
                onChange={(e) => setSourceAuthor(e.target.value)}
                placeholder="Ör. Prof. Dr. ... / Resmi Gazete"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hukuk Dalı (Boşsa otomatik)</label>
              <input
                type="text"
                value={lawBranch}
                onChange={(e) => setLawBranch(e.target.value)}
                placeholder="Ceza Hukuku, İş Hukuku, Medeni Hukuk..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          {inputMode === "file" ? (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".udf,.pdf,.docx,.tif,.tiff,.rtf,.txt,.md"
                onChange={(e) => {
                  appendPickedFiles(e.target.files);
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
                  appendPickedFiles(e.target.files);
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
                onDrop={handleModalDrop}
                className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${
                  dragOver ? "border-[#c59b49] bg-amber-50/40" : "border-slate-300 bg-slate-50"
                }`}
              >
                <UploadCloud className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <div className="text-xs font-semibold text-slate-800">
                  Dosya veya birden fazla klasörü sürükleyin ya da aşağıdan seçin
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  .pdf, .docx, .udf, çok sayfalı .tif/.tiff (OCR), .txt, .rtf (alt klasörler dahil)
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-semibold cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#c59b49]" />
                    Dosya Seç
                  </button>
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#0b1628] text-xs font-semibold cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-[#9a7224]" />
                    Klasör Ekle
                  </button>
                </div>
              </div>

              {scanNotice && (
                <div className="px-3 py-1.5 rounded-lg bg-slate-100 text-[11px] text-slate-700 font-medium">
                  {scanNotice}
                </div>
              )}

              {files.length > 0 && (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-36 overflow-y-auto">
                  {files.map((f, idx) => (
                    <div key={`${(f as any).webkitRelativePath || f.name}-${idx}`} className="px-3 py-2 flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-slate-800 truncate">{(f as any).webkitRelativePath || f.name}</span>
                      <div className="flex items-center gap-2.5 shrink-0">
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
              )}
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  Kaynak Metni (Ctrl+V ile yapıştırın)
                </label>
                <span className="text-[11px] text-slate-500">
                  {pastedText.length.toLocaleString("tr-TR")} karakter
                </span>
              </div>
              <textarea
                rows={11}
                required
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder={`Örnek (Mevzuat seçiliyse "Madde 86 - ..." kalıbıyla otomatik madde madde parçalanır):\n\nMadde 86 - (1) Kasten başkasının vücuduna acı veren veya sağlığının ya da algılama yeteneğinin bozulmasına neden olan kişi...`}
                className="w-full p-3.5 rounded-xl border border-slate-300 text-sm font-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Etiketler (virgülle ayırın)</label>
            <input
              type="text"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="tck, cmk, doktrin, ceza muhakemesi"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? progressText || "Şifreleniyor & İndeksleniyor..."
                : inputMode === "file"
                ? `Kütüphaneye Yükle (${files.length})`
                : "Yapıştırılan Metni Kaydet"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
