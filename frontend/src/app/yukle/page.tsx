"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ClipboardPaste,
  FileWarning,
  FolderOpen,
  FolderPlus,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ScanText,
  ShieldCheck,
  SkipForward,
  UploadCloud,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, DocumentSummary, formatBytes } from "@/lib/api";
import { extractFilesFromDataTransfer, filterSupportedFiles, mergeUniqueFiles } from "@/lib/folderUpload";

type QueueItemStatus = "pending" | "uploading" | "uploaded" | "duplicate" | "error";

interface QueueItem {
  key: string;
  file: File;
  displayPath: string;
  status: QueueItemStatus;
  error?: string;
  docId?: string;
  ocrUsed?: boolean;
  pageCount?: number;
}

interface SavedUploadReport {
  updatedAt: string;
  libraryType: "petition" | "source";
  totalSelected: number;
  uploadedNames: string[];
  duplicateNames: string[];
  errorItems: { name: string; error: string }[];
  remainingNames: string[];
}

const REPORT_STORAGE_KEY = "ata_last_upload_report_v1";

function loadSavedReport(): SavedUploadReport | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(REPORT_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedUploadReport) : null;
  } catch {
    return null;
  }
}

function saveReport(report: SavedUploadReport | null) {
  if (typeof window === "undefined") return;
  try {
    if (!report) {
      window.localStorage.removeItem(REPORT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(REPORT_STORAGE_KEY, JSON.stringify(report));
    }
  } catch {
    // yoksay
  }
}

export default function UploadPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const pauseRequestedRef = useRef(false);
  const wakeLockRef = useRef<any>(null);

  const [inputMode, setInputMode] = useState<"file" | "paste">("file");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [checkingExisting, setCheckingExisting] = useState(false);
  const [scanNotice, setScanNotice] = useState("");
  const [wakeLockActive, setWakeLockActive] = useState(false);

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
  const [paused, setPaused] = useState(false);
  const [currentFileLabel, setCurrentFileLabel] = useState("");
  const [uploaded, setUploaded] = useState<DocumentSummary[]>([]);
  const [errors, setErrors] = useState<{ filename: string; error: string }[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [lastReport, setLastReport] = useState<SavedUploadReport | null>(null);

  useEffect(() => {
    setLastReport(loadSavedReport());
  }, []);

  // Yükleme sürerken sayfanın yanlışlıkla yenilenmesini/kapanmasını uyar
  useEffect(() => {
    if (!uploading) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "Belge yüklemesi devam ediyor. Sayfadan ayrılırsanız kalan dosyalar duracaktır.";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [uploading]);

  const acquireWakeLock = useCallback(async () => {
    try {
      if (typeof navigator !== "undefined" && "wakeLock" in navigator) {
        wakeLockRef.current = await (navigator as any).wakeLock.request("screen");
        setWakeLockActive(true);
        wakeLockRef.current.addEventListener?.("release", () => setWakeLockActive(false));
      }
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      // yoksay
    } finally {
      setWakeLockActive(false);
    }
  }, []);

  // Sekme tekrar görünür olursa Wake Lock'u yeniden al
  useEffect(() => {
    if (!uploading) return;
    const onVis = () => {
      if (document.visibilityState === "visible" && uploading) {
        acquireWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [uploading, acquireWakeLock]);

  const checkExistingAgainstServer = useCallback(
    async (items: QueueItem[], targetLib: "petition" | "source") => {
      const pendingNames = items.filter((it) => it.status === "pending").map((it) => it.file.name);
      if (pendingNames.length === 0) return items;
      setCheckingExisting(true);
      try {
        const res = await apiFetch<{ existing_filenames: string[] }>("/api/documents/check-existing", {
          method: "POST",
          body: JSON.stringify({ filenames: pendingNames, library_type: targetLib }),
        });
        const existingSet = new Set((res.existing_filenames || []).map((n) => n.trim().toLowerCase()));
        if (existingSet.size === 0) return items;
        return items.map((it) =>
          it.status === "pending" && existingSet.has(it.file.name.trim().toLowerCase())
            ? { ...it, status: "duplicate" as const }
            : it
        );
      } catch {
        return items;
      } finally {
        setCheckingExisting(false);
      }
    },
    []
  );

  // Hedef kütüphane (Dilekçe / Kaynak) değiştiğinde mevcut dosyaları yeniden kontrol et
  async function handleLibraryChange(nextLib: "petition" | "source") {
    setLibraryType(nextLib);
    if (queue.length > 0 && !uploading) {
      const resetItems: QueueItem[] = queue.map((it) =>
        it.status === "duplicate" ? { ...it, status: "pending" } : it
      );
      const checked = await checkExistingAgainstServer(resetItems, nextLib);
      setQueue(checked);
    }
  }

  async function appendScannedFiles(
    accepted: File[],
    skippedCount: number,
    skippedJpegCount: number,
    skippedTooLargeCount: number,
    folderCount: number
  ) {
    const existingFiles = queue.map((q) => q.file);
    const { files: merged, duplicateInBatch } = mergeUniqueFiles(existingFiles, accepted);
    const newlyAdded = merged.slice(existingFiles.length);

    const newItems: QueueItem[] = newlyAdded.map((f) => ({
      key: `${(f as any).webkitRelativePath || f.name}::${f.size}::${f.lastModified}`,
      file: f,
      displayPath: (f as any).webkitRelativePath || f.name,
      status: "pending",
    }));

    const combined = [...queue, ...newItems];
    const checked = await checkExistingAgainstServer(combined, libraryType);
    setQueue(checked);

    const alreadyInDbCount = checked.filter(
      (it) => it.status === "duplicate" && newItems.some((n) => n.key === it.key)
    ).length;

    const parts: string[] = [];
    if (folderCount > 0) parts.push(`${folderCount} klasörden`);
    parts.push(`${newlyAdded.length} belge incelendi`);
    if (alreadyInDbCount > 0) parts.push(`${alreadyInDbCount} tanesi arşivde zaten mevcut (atlandı)`);
    if (skippedJpegCount > 0) parts.push(`${skippedJpegCount} görsel dosyası (JPG/PNG/vb.) ayıklandı`);
    if (skippedTooLargeCount > 0) parts.push(`${skippedTooLargeCount} adet 10 MB üstü ağır dosya atlandı`);
    const otherSkipped = Math.max(0, skippedCount - skippedJpegCount - skippedTooLargeCount);
    if (otherSkipped > 0) parts.push(`${otherSkipped} desteklenmeyen dosya atlandı`);
    if (duplicateInBatch > 0) parts.push(`${duplicateInBatch} aynı adlı mükerrer dosya elendi`);
    setScanNotice(parts.join(" · ") + ".");
  }

  async function addFiles(incoming: FileList | null) {
    if (!incoming) return;
    const { accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount } = filterSupportedFiles(incoming);
    await appendScannedFiles(accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount);
  }

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const { accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount } = await extractFilesFromDataTransfer(e.dataTransfer);
    await appendScannedFiles(accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount);
  }

  function persistQueueSnapshot(items: QueueItem[], lib: "petition" | "source") {
    const report: SavedUploadReport = {
      updatedAt: new Date().toISOString(),
      libraryType: lib,
      totalSelected: items.length,
      uploadedNames: items.filter((i) => i.status === "uploaded").map((i) => i.displayPath),
      duplicateNames: items.filter((i) => i.status === "duplicate").map((i) => i.displayPath),
      errorItems: items
        .filter((i) => i.status === "error")
        .map((i) => ({ name: i.displayPath, error: i.error || "Hata" })),
      remainingNames: items
        .filter((i) => i.status === "pending" || i.status === "uploading")
        .map((i) => i.displayPath),
    };
    setLastReport(report);
    saveReport(report);
  }

  async function uploadSingleFileWithRetry(item: QueueItem, singleTitle: string): Promise<{
    status: "uploaded" | "duplicate" | "error";
    doc?: DocumentSummary;
    error?: string;
  }> {
    const maxAttempts = 2;
    let lastErr = "Yükleme başarısız.";

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 35_000);
      try {
        const fd = new FormData();
        fd.append("files", item.file);
        fd.append("library_type", libraryType);
        if (singleTitle) fd.append("title", singleTitle);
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

        const res = await apiFetch<{ uploaded: DocumentSummary[]; errors: { filename: string; error: string }[] }>(
          "/api/documents/upload",
          { method: "POST", body: fd, signal: controller.signal }
        );
        clearTimeout(timeoutId);

        if (res.uploaded && res.uploaded.length > 0) {
          const doc = res.uploaded[0];
          return { status: doc.is_duplicate ? "duplicate" : "uploaded", doc };
        }
        if (res.errors && res.errors.length > 0) {
          // Sunucu kasıtlı olarak atladıysa (taranmış/görsel PDF, büyük dosya vb.) tekrar deneme, anında sıradakine geç
          return { status: "error", error: res.errors[0].error };
        }
        return { status: "error", error: "Sunucudan boş yanıt döndü." };
      } catch (err: any) {
        clearTimeout(timeoutId);
        const isAbort = err?.name === "AbortError";
        lastErr = isAbort
          ? "Zaman aşımı (35 sn — ağır/sorunlu dosya otomatik atlandı)."
          : err?.message || "Ağ / sunucu bağlantı hatası.";
        // Zaman aşımında kuyruğu kilitlemeden hemen atla; sadece ağ/502 hatasında 1 kez tekrar dene
        if (isAbort || attempt >= maxAttempts || pauseRequestedRef.current) {
          break;
        }
        setCurrentFileLabel(`${item.file.name} (yeniden deneniyor...)`);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    return { status: "error", error: lastErr };
  }

  async function processQueue(retryErrorsOnly = false) {
    let working: QueueItem[] = queue.map((it) =>
      retryErrorsOnly && it.status === "error" ? { ...it, status: "pending", error: undefined } : it
    );
    if (retryErrorsOnly) setQueue(working);

    const hasPending = working.some((it) => it.status === "pending");
    if (!hasPending) return;

    pauseRequestedRef.current = false;
    setPaused(false);
    setUploading(true);
    await acquireWakeLock();

    const singleTitle = working.length === 1 && title.trim() ? title.trim() : "";

    try {
      for (let i = 0; i < working.length; i++) {
        if (pauseRequestedRef.current) {
          setPaused(true);
          break;
        }
        if (working[i].status !== "pending") continue;

        working = working.map((it, idx) => (idx === i ? { ...it, status: "uploading", error: undefined } : it));
        setQueue(working);
        setCurrentFileLabel(working[i].displayPath);

        const outcome = await uploadSingleFileWithRetry(working[i], singleTitle);

        working = working.map((it, idx) =>
          idx === i
            ? {
                ...it,
                status: outcome.status,
                error: outcome.error,
                docId: outcome.doc?.id,
                ocrUsed: outcome.doc?.ocr_used,
                pageCount: outcome.doc?.page_count,
              }
            : it
        );
        setQueue(working);
        persistQueueSnapshot(working, libraryType);

        if (outcome.doc && outcome.status === "uploaded") {
          setUploaded((prev) => [outcome.doc!, ...prev]);
        } else if (outcome.status === "error") {
          setErrors((prev) => [...prev, { filename: working[i].displayPath, error: outcome.error || "Hata" }]);
        }
      }
    } finally {
      setUploading(false);
      setCurrentFileLabel("");
      await releaseWakeLock();
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    setErrors([]);

    if (inputMode === "paste") {
      setUploaded([]);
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

    await processQueue(false);
  }

  const pendingCount = queue.filter((i) => i.status === "pending").length;
  const uploadedCount = queue.filter((i) => i.status === "uploaded").length;
  const duplicateCount = queue.filter((i) => i.status === "duplicate").length;
  const errorCount = queue.filter((i) => i.status === "error").length;
  const doneCount = uploadedCount + duplicateCount + errorCount;
  const percent = queue.length > 0 ? Math.round((doneCount / queue.length) * 100) : 0;

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-4xl mx-auto space-y-4 sm:space-y-6">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <UploadCloud className="w-5 h-5 text-[#c59b49] shrink-0" />
            Belge Yükleme, Çoklu Klasör & Türkçe OCR Merkezi
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Tüm görsel dosyaları (JPG, PNG, BMP, WEBP, GIF vb.) ve sistemde zaten kayıtlı aynı adlı mükerrer dosyalar otomatik elenir.
          </p>
        </div>

        {/* Sayfa yenilendiyse önceki oturum raporu */}
        {lastReport && queue.length === 0 && (
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-800">
                Son Yükleme Oturumu Özeti ({new Date(lastReport.updatedAt).toLocaleString("tr-TR")})
              </div>
              <button
                type="button"
                onClick={() => {
                  setLastReport(null);
                  saveReport(null);
                }}
                className="text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Özeti Kapat
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-semibold">
                Yüklendi: {lastReport.uploadedNames.length}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 font-semibold">
                Mükerrer / Atlandı: {lastReport.duplicateNames.length}
              </span>
              {lastReport.remainingNames.length > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-blue-100 text-blue-900 font-semibold">
                  Yarıda Kalan: {lastReport.remainingNames.length}
                </span>
              )}
              {lastReport.errorItems.length > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-red-100 text-red-900 font-semibold">
                  Hatalı: {lastReport.errorItems.length}
                </span>
              )}
            </div>
            {lastReport.remainingNames.length > 0 && (
              <p className="text-slate-600">
                <strong>Kaldığınız yerden devam etmek için:</strong> Aynı klasörü aşağıdan tekrar seçmeniz yeterli — sistem daha önce yüklenen{" "}
                <strong>{lastReport.uploadedNames.length + lastReport.duplicateNames.length}</strong> belgeyi otomatik atlayıp yalnızca kalan{" "}
                <strong>{lastReport.remainingNames.length}</strong> belgeyi yükler.
              </p>
            )}
          </div>
        )}

        <form onSubmit={handleUpload} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-xs">
          {/* Hedef Kütüphane */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={uploading}
              onClick={() => handleLibraryChange("petition")}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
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
              disabled={uploading}
              onClick={() => handleLibraryChange("source")}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setInputMode("file")}
              className={`flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                inputMode === "file" ? "bg-white text-[#0b1628] shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FolderOpen className="w-4 h-4 text-[#c59b49]" />
              Bilgisayardan Dosya / Klasör Seç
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
                accept=".udf,.tif,.tiff,.pdf,.docx,.rtf,.txt,.md"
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
                className={`border-2 border-dashed rounded-2xl p-5 sm:p-8 text-center transition-colors ${
                  dragOver ? "border-[#c59b49] bg-amber-50/40" : "border-slate-300 bg-slate-50/70"
                }`}
              >
                <UploadCloud className="w-10 h-10 text-slate-400 mx-auto mb-2" />
                <div className="text-sm font-semibold text-slate-800">
                  Dosya veya birden fazla klasörü sürükleyip bırakın ya da aşağıdan seçin
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  `.udf`, `.pdf`, `.docx`, `.tif/.tiff`, `.txt`, `.rtf` kabul edilir · <strong>Tüm görsel dosyaları (`.jpg/.png/.bmp/.webp/.gif`) otomatik elenir</strong>
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 mt-4">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0b1628] text-white text-xs font-semibold cursor-pointer hover:bg-[#13233d] disabled:opacity-50"
                  >
                    <FolderOpen className="w-4 h-4 text-[#c59b49]" />
                    Bilgisayardan Dosya Seç
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#0b1628] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <FolderPlus className="w-4 h-4 text-[#9a7224]" />
                    Klasör Ekle (Çoklu Klasör Destekli)
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 mt-2.5">
                  Aynı klasörü tekrar seçtiğinizde önceden yüklenen dosyalar otomatik atlanır, yalnızca kalanlar yüklenir.
                </p>
              </div>

              {(scanNotice || checkingExisting) && (
                <div className="px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700 font-medium">
                  {checkingExisting ? "Arşivdeki mevcut dosyalarla mükerrer kontrolü yapılıyor..." : scanNotice}
                </div>
              )}

              {queue.length > 0 && (
                <div className="space-y-2.5">
                  {/* Canlı Özet Barı */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
                        Toplam: {queue.length}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800">
                        Bekleyen: {pendingCount}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800">
                        Yüklendi: {uploadedCount}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800">
                        Mükerrer / Atlandı: {duplicateCount}
                      </span>
                      {errorCount > 0 && (
                        <span className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700">
                          Hata: {errorCount}
                        </span>
                      )}
                    </div>
                    {!uploading && (
                      <button
                        type="button"
                        onClick={() => {
                          setQueue([]);
                          setScanNotice("");
                          setPaused(false);
                        }}
                        className="text-red-600 hover:underline font-semibold cursor-pointer"
                      >
                        Kuyruğu Temizle
                      </button>
                    )}
                  </div>

                  {/* Dosya Bazlı Canlı Durum Listesi */}
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {queue.map((it) => (
                      <div key={it.key} className="flex items-center justify-between px-3.5 py-2 text-xs gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-800 truncate" title={it.displayPath}>
                            {it.displayPath}
                          </div>
                          {it.error && <div className="text-[11px] text-red-600 truncate">{it.error}</div>}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="text-slate-400">{formatBytes(it.file.size)}</span>
                          {it.status === "pending" && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">Bekliyor</span>
                          )}
                          {it.status === "uploading" && (
                            <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold animate-pulse">
                              Yükleniyor...
                            </span>
                          )}
                          {it.status === "uploaded" && (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> Yüklendi
                            </span>
                          )}
                          {it.status === "duplicate" && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold inline-flex items-center gap-1">
                              <SkipForward className="w-3 h-3" /> Zaten Mevcut
                            </span>
                          )}
                          {it.status === "error" && (
                            <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 font-semibold">Hata</span>
                          )}
                          {!uploading && it.status === "pending" && (
                            <button
                              type="button"
                              onClick={() => setQueue((prev) => prev.filter((x) => x.key !== it.key))}
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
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
            {(inputMode === "paste" || queue.length <= 1) && (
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

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isConfidential}
                onChange={(e) => setIsConfidential(e.target.checked)}
              />
              <Lock className="w-3.5 h-3.5 text-amber-600" />
              Gizli dosya (yalnızca Yönetici ve yetkili avukatlar görebilir)
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {uploading && (
                <button
                  type="button"
                  onClick={() => {
                    pauseRequestedRef.current = true;
                  }}
                  className="px-4 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Pause className="w-3.5 h-3.5" /> Duraklat
                </button>
              )}

              {!uploading && errorCount > 0 && (
                <button
                  type="button"
                  onClick={() => processQueue(true)}
                  className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Hatalıları Tekrar Dene ({errorCount})
                </button>
              )}

              <button
                type="submit"
                disabled={uploading || checkingExisting || (inputMode === "file" && pendingCount === 0)}
                className="px-6 py-2.5 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer flex items-center gap-2"
              >
                {inputMode === "file" ? (
                  paused ? (
                    <Play className="w-4 h-4 text-[#c59b49]" />
                  ) : (
                    <UploadCloud className="w-4 h-4 text-[#c59b49]" />
                  )
                ) : (
                  <ClipboardPaste className="w-4 h-4 text-[#c59b49]" />
                )}
                {uploading
                  ? `İşleniyor (${doneCount}/${queue.length})...`
                  : inputMode === "file"
                  ? paused
                    ? `Kaldığı Yerden Devam Et (${pendingCount})`
                    : `Yeni Belgeleri Yükle (${pendingCount})`
                  : "Yapıştırılan Metni Kaydet"}
              </button>
            </div>
          </div>

          {uploading && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-blue-900">
                <span className="truncate">
                  İşleniyor ({doneCount} / {queue.length}): {currentFileLabel}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {wakeLockActive && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px]">
                      <ShieldCheck className="w-3 h-3" /> Ekran açık tutuluyor
                    </span>
                  )}
                  <span>{percent}%</span>
                </div>
              </div>
              <div className="w-full h-2 bg-blue-200/70 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0b1628] transition-all duration-300"
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          )}
        </form>

        {/* Yeni Yüklenen Belgeler */}
        {uploaded.length > 0 && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 space-y-2.5">
            <div className="text-sm font-bold text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" /> {uploaded.length} yeni belge başarıyla kasaya eklendi
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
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
              <FileWarning className="w-4 h-4" /> Hata alınan dosyalar ({errors.length})
            </div>
            <div className="max-h-48 overflow-y-auto space-y-1">
              {errors.map((e, idx) => (
                <div key={idx} className="text-xs text-red-700">
                  <strong>{e.filename}:</strong> {e.error}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
