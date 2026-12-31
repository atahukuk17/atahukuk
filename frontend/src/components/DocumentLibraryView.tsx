"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Download,
  Edit3,
  FileCheck2,
  FileCode2,
  FileText,
  Filter,
  Lock,
  Save,
  ScanText,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  apiFetch,
  DocumentDetail,
  DocumentSummary,
  downloadFile,
  formatBytes,
  formatDateTR,
} from "@/lib/api";
import { useAuth } from "./AuthProvider";

interface Props {
  libraryType: "petition" | "source";
  heading: string;
  subtitle: string;
  headerAction?: React.ReactNode;
  refreshSignal?: number;
  forceSelectId?: string | null;
}

const SOURCE_TABS = [
  { key: "", label: "Tümü" },
  { key: "mevzuat", label: "Mevzuat (Kanunlar)" },
  { key: "doktrin", label: "Doktrin & Kitaplar" },
  { key: "makale", label: "Makaleler" },
  { key: "ictihat", label: "Doğrulanmış Emsal" },
];

export function DocumentLibraryView({
  libraryType,
  heading,
  subtitle,
  headerAction,
  refreshSignal = 0,
  forceSelectId = null,
}: Props) {
  const { user } = useAuth();
  const searchParams = useSearchParams();

  const [q, setQ] = useState(searchParams.get("q") || "");
  const [mode, setMode] = useState<"both" | "title" | "content">(
    (searchParams.get("mode") as "both" | "title" | "content") || "both"
  );
  const [lawBranch, setLawBranch] = useState("");
  const [docSubtype, setDocSubtype] = useState("");
  const [sourceCategory, setSourceCategory] = useState("");
  const [fileExt, setFileExt] = useState("");

  const [items, setItems] = useState<DocumentSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState<{
    law_branches: string[];
    doc_subtypes: string[];
    file_exts: string[];
  }>({ law_branches: [], doc_subtypes: [], file_exts: [] });

  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("doc") || null);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [detailTab, setDetailTab] = useState<"text" | "chunks">("text");
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBranch, setEditBranch] = useState("");
  const [editSubtype, setEditSubtype] = useState("");
  const [editCourt, setEditCourt] = useState("");
  const [editCaseNo, setEditCaseNo] = useState("");
  const [editAuthor, setEditAuthor] = useState("");
  const [editText, setEditText] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editConf, setEditConf] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const fetchList = useCallback(async () => {
    setLoading(true);
    setListError("");
    try {
      const params = new URLSearchParams();
      params.set("library_type", libraryType);
      params.set("mode", mode);
      if (q.trim()) params.set("q", q.trim());
      if (lawBranch) params.set("law_branch", lawBranch);
      if (docSubtype) params.set("doc_subtype", docSubtype);
      if (sourceCategory) params.set("source_category", sourceCategory);
      if (fileExt) params.set("file_ext", fileExt);
      params.set("limit", "100");

      const data = await apiFetch<{
        items: DocumentSummary[];
        total: number;
        facets: { law_branches: string[]; doc_subtypes: string[]; file_exts: string[] };
      }>(`/api/documents?${params.toString()}`);

      setItems(data.items);
      setTotal(data.total);
      setFacets(data.facets);
      setSelectedIds((prev) => prev.filter((id) => data.items.some((it) => it.id === id)));
    } catch (err: any) {
      setListError(err?.message || "Belgeler yüklenirken sunucu yanıt vermedi.");
    } finally {
      setLoading(false);
    }
  }, [libraryType, q, mode, lawBranch, docSubtype, sourceCategory, fileExt]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchList();
    }, 180);
    return () => clearTimeout(timer);
  }, [fetchList, refreshSignal]);

  const loadDetail = useCallback(async (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    setEditing(false);
    setStatusMsg("");
    try {
      const data = await apiFetch<{ document: DocumentDetail }>(`/api/documents/${id}`);
      setDetail(data.document);
      setEditTitle(data.document.title);
      setEditBranch(data.document.law_branch);
      setEditSubtype(data.document.doc_subtype);
      setEditCourt(data.document.court_name);
      setEditCaseNo(data.document.case_number);
      setEditAuthor(data.document.source_author);
      setEditText(data.document.full_text);
      setEditTags(data.document.tags.join(", "));
      setEditConf(data.document.is_confidential);
    } catch (err: any) {
      setStatusMsg(err.message || "Belge açılamadı.");
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialDoc = forceSelectId || searchParams.get("doc");
    if (initialDoc) loadDetail(initialDoc);
  }, [forceSelectId, searchParams, loadDetail]);

  async function handleSaveEdit() {
    if (!detail) return;
    setSaving(true);
    setStatusMsg("");
    try {
      await apiFetch(`/api/documents/${detail.id}`, {
        method: "PUT",
        body: JSON.stringify({
          title: editTitle,
          law_branch: editBranch,
          doc_subtype: editSubtype,
          court_name: editCourt,
          case_number: editCaseNo,
          source_author: editAuthor,
          full_text: editText,
          tags: editTags.split(",").map((s) => s.trim()).filter(Boolean),
          is_confidential: editConf,
        }),
      });
      setEditing(false);
      setStatusMsg("Belge güncellendi ve arama indeksi yenilendi.");
      await Promise.all([loadDetail(detail.id), fetchList()]);
    } catch (err: any) {
      setStatusMsg(err.message || "Kaydedilemedi.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!detail) return;
    if (!window.confirm(`"${detail.title}" belgesini şifreli kasadan kalıcı olarak silmek istediğinize emin misiniz?`)) {
      return;
    }
    try {
      await apiFetch(`/api/documents/${detail.id}`, { method: "DELETE" });
      setDetail(null);
      setSelectedId(null);
      fetchList();
    } catch (err: any) {
      alert(err.message || "Silme işlemi başarısız.");
    }
  }

  const canBulkDelete = Boolean(user && user.role !== "intern");
  const allVisibleSelected = items.length > 0 && items.every((it) => selectedIds.includes(it.id));

  function toggleSelectItem(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAll() {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((it) => it.id));
    }
  }

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    if (
      !window.confirm(
        `Seçili ${selectedIds.length} belgeyi şifreli kasadan kalıcı olarak silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`
      )
    ) {
      return;
    }
    setBulkDeleting(true);
    try {
      const res = await apiFetch<{ deleted_ids: string[]; deleted_count: number; skipped: { id: string; reason: string }[] }>(
        "/api/documents/bulk-delete",
        {
          method: "POST",
          body: JSON.stringify({ doc_ids: selectedIds }),
        }
      );
      if (selectedId && res.deleted_ids.includes(selectedId)) {
        setDetail(null);
        setSelectedId(null);
      }
      setSelectedIds([]);
      if (res.skipped?.length) {
        alert(
          `${res.deleted_count} belge silindi. ${res.skipped.length} belge yetki nedeniyle atlandı: ${res.skipped
            .map((s) => s.reason)
            .slice(0, 3)
            .join(" | ")}`
        );
      }
      await fetchList();
    } catch (err: any) {
      alert(err.message || "Toplu silme işlemi başarısız.");
    } finally {
      setBulkDeleting(false);
    }
  }

  const canDelete = detail && user && (user.role === "admin" || (user.role === "lawyer" && detail.created_by === user.id));
  const canEdit = detail && user && (user.role !== "intern" || detail.created_by === user.id);

  return (
    <div className="p-3 sm:p-6 max-w-[1600px] mx-auto space-y-4 sm:space-y-5">
      {/* Üst Başlık & Arama Çubuğu */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
              {libraryType === "petition" ? (
                <FileText className="w-5 h-5 text-[#c59b49] shrink-0" />
              ) : (
                <BookOpen className="w-5 h-5 text-[#c59b49] shrink-0" />
              )}
              <span className="truncate">{heading}</span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-slate-100 text-slate-700">
              {total} belge listeleniyor
            </span>
            {headerAction}
          </div>
        </div>

        {/* Kaynak Kütüphanesi Sekmeleri */}
        {libraryType === "source" && (
          <div className="flex flex-wrap gap-2">
            {SOURCE_TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setSourceCategory(t.key)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  sourceCategory === t.key
                    ? "bg-[#0b1628] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        {/* Hibrit Arama Çubuğu + Başlık / İçerik / Her İkisi Modu */}
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={
                mode === "title"
                  ? "Yalnızca belge başlıklarında ara (ör. istinaf, TCK, işe iade)..."
                  : mode === "content"
                  ? "Yalnızca belge içeriklerinde ara (ör. zamanaşımı, TCK 86, meşru müdafaa)..."
                  : "Başlık ve içerikte tam metin ara (Türkçe karakter duyarsız)..."
              }
              className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
            />
            {q && (
              <button
                onClick={() => setQ("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 sm:inline-flex rounded-xl bg-slate-100 p-1 shrink-0 border border-slate-200">
            {[
              { id: "both", label: "Başlık + İçerik" },
              { id: "title", label: "Başlık" },
              { id: "content", label: "İçerik" },
            ].map((m) => (
              <button
                key={m.id}
                onClick={() => setMode(m.id as any)}
                className={`px-2 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all cursor-pointer truncate ${
                  mode === m.id
                    ? "bg-[#0b1628] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Alt Filtreler */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <span className="text-xs font-medium text-slate-500 flex items-center gap-1">
            <Filter className="w-3.5 h-3.5" /> Filtrele:
          </span>
          <select
            value={lawBranch}
            onChange={(e) => setLawBranch(e.target.value)}
            className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
          >
            <option value="">Tüm Hukuk Dalları</option>
            {facets.law_branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          {libraryType === "petition" && (
            <select
              value={docSubtype}
              onChange={(e) => setDocSubtype(e.target.value)}
              className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              <option value="">Tüm Dilekçe Türleri</option>
              {facets.doc_subtypes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}

          <select
            value={fileExt}
            onChange={(e) => setFileExt(e.target.value)}
            className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
          >
            <option value="">Tüm Dosya Türleri</option>
            {facets.file_exts.map((ext) => (
              <option key={ext} value={ext}>
                {ext.toUpperCase()}
              </option>
            ))}
          </select>

          {(lawBranch || docSubtype || fileExt || sourceCategory || q) && (
            <button
              onClick={() => {
                setQ("");
                setLawBranch("");
                setDocSubtype("");
                setFileExt("");
                setSourceCategory("");
              }}
              className="text-xs text-red-600 hover:underline ml-1 cursor-pointer"
            >
              Filtreleri temizle
            </button>
          )}
        </div>
      </div>

      {/* Ana İki Kolon: Sonuç Listesi + Detay & Önizleme (Mobilde belge seçilince tam ekran detay) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Liste Kolonu */}
        <div className={`lg:col-span-5 space-y-2.5 ${selectedId ? "hidden lg:block" : "block"}`}>
          {!loading && items.length > 0 && canBulkDelete && (
            <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  className="w-4 h-4 rounded border-slate-300 accent-[#0b1628] cursor-pointer"
                />
                <span>
                  {allVisibleSelected
                    ? `Tümünün Seçimini Kaldır (${items.length})`
                    : `Tümünü Seç (${items.length})`}
                </span>
              </label>

              {selectedIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Temizle
                  </button>
                  <button
                    type="button"
                    disabled={bulkDeleting}
                    onClick={handleBulkDelete}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {bulkDeleting ? "Siliniyor..." : `Seçilenleri Sil (${selectedIds.length})`}
                  </button>
                </div>
              )}
            </div>
          )}

          {loading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
              Belgeler taranıyor...
            </div>
          ) : listError ? (
            <div className="bg-red-50 rounded-2xl border border-red-200 p-6 text-center space-y-3">
              <div className="text-sm font-semibold text-red-800">Belgeler yüklenemedi</div>
              <p className="text-xs text-red-700">{listError}</p>
              <button
                onClick={() => fetchList()}
                className="px-4 py-1.5 rounded-lg bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
              >
                Tekrar Dene
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">Eşleşen belge bulunamadı</div>
              <p className="text-xs text-slate-500">
                Arama modunu değiştirin veya Belge Yükle ekranından yeni `.udf` / `.tif` / `.pdf` / `.docx` dosyaları ekleyin.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const active = selectedId === item.id;
              const isChecked = selectedIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => loadDetail(item.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      loadDetail(item.id);
                    }
                  }}
                  className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer ${
                    active
                      ? "bg-[#0b1628] text-white border-[#0b1628] shadow-md"
                      : isChecked
                      ? "bg-amber-50/70 border-[#c59b49] text-slate-800 shadow-2xs"
                      : "bg-white hover:border-slate-300 border-slate-200/90 text-slate-800 shadow-2xs"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {canBulkDelete && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          onClick={(e) => toggleSelectItem(item.id, e)}
                          aria-label={`${item.title} belgesini seç`}
                          className="mt-0.5 w-4 h-4 shrink-0 rounded border-slate-300 accent-[#c59b49] cursor-pointer"
                        />
                      )}
                      <div className="font-semibold text-sm leading-snug line-clamp-2 flex items-center gap-1.5">
                        {item.is_confidential && (
                          <Lock className={`w-3.5 h-3.5 shrink-0 ${active ? "text-amber-300" : "text-amber-600"}`} />
                        )}
                        <span>{item.title}</span>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                        item.file_ext === ".udf"
                          ? active
                            ? "bg-[#c59b49] text-[#0b1628]"
                            : "bg-amber-100 text-amber-900"
                          : active
                          ? "bg-slate-700 text-slate-200"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {item.file_ext.replace(".", "")}
                    </span>
                  </div>

                  <p className={`text-xs mt-1.5 line-clamp-2 leading-relaxed ${active ? "text-slate-300" : "text-slate-500"}`}>
                    {item.snippet}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 mt-3">
                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                        active ? "bg-slate-800 text-slate-200" : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {item.law_branch}
                    </span>
                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                        active ? "bg-slate-800 text-slate-200" : "bg-blue-50 text-blue-800"
                      }`}
                    >
                      {item.doc_subtype}
                    </span>
                    {item.ocr_used && (
                      <span
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full flex items-center gap-1 ${
                          active ? "bg-emerald-900/60 text-emerald-200" : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        <ScanText className="w-2.5 h-2.5" /> OCR ({item.page_count} s.)
                      </span>
                    )}
                    <span className={`ml-auto text-[10px] ${active ? "text-slate-400" : "text-slate-400"}`}>
                      {formatDateTR(item.created_at).split(" ")[0]}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Sağ Detay, Düzenleme ve .UDF Çıkarma Paneli */}
        <div
          className={`lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 shadow-xs min-h-[420px] sm:min-h-[520px] ${
            selectedId ? "block" : "hidden lg:block"
          }`}
        >
          {selectedId && (
            <div className="lg:hidden px-4 py-3 border-b border-slate-200 bg-slate-50 rounded-t-2xl flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setDetail(null);
                  setEditing(false);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1628] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 text-[#c59b49]" />
                Belge Listesine Dön
              </button>
            </div>
          )}
          {detailLoading ? (
            <div className="p-12 text-center text-sm text-slate-500">Şifreli kasadan belge yükleniyor...</div>
          ) : !detail ? (
            <div className="p-14 text-center space-y-2">
              <FileCode2 className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">Önizleme için soldan bir belge seçin</div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Belgenin tam içeriğini görüntüleyebilir, düzenleyebilir, orijinal dosyayı indirebilir veya tek tıkla UYAP uyumlu <strong>.udf</strong> formatında dışa aktarabilirsiniz.
              </p>
            </div>
          ) : (
            <div className="flex flex-col h-full">
              {/* Detay Üst Bar */}
              <div className="p-5 border-b border-slate-200 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {detail.is_confidential && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                          <Lock className="w-3 h-3" /> GİZLİ DOSYA
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">
                        {detail.original_filename} · {formatBytes(detail.file_size)} · {detail.page_count} sayfa
                      </span>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 mt-1 break-words">{detail.title}</h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => downloadFile(`/api/documents/${detail.id}/export-udf`, `${detail.title}.udf`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-semibold cursor-pointer"
                      title="UYAP Doküman Editörü ile açılabilir .udf indir"
                    >
                      <FileCheck2 className="w-3.5 h-3.5 text-[#c59b49]" />
                      .UDF İndir
                    </button>
                    <button
                      onClick={() => downloadFile(`/api/documents/${detail.id}/export-docx`, `${detail.title}.docx`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      .DOCX
                    </button>
                    <button
                      onClick={() => downloadFile(`/api/documents/${detail.id}/download`, detail.original_filename)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
                    >
                      Orijinal ({detail.file_ext})
                    </button>
                    <Link
                      href={`/atolye?ref=${detail.id}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold"
                      title="Bu belgeyi Dilekçe Atölyesi & Pro Köprü'de sabit kaynak olarak aç"
                    >
                      Atölyede Referans Al →
                    </Link>
                    {canEdit && (
                      <button
                        onClick={() => setEditing((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        {editing ? "İptal" : "Düzenle"}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        onClick={handleDelete}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 hover:bg-red-50 text-red-600 text-xs font-medium cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Meta Çipleri */}
                <div className="flex flex-wrap gap-2 text-xs text-slate-600">
                  <span className="px-2.5 py-1 rounded-md bg-slate-100">
                    <strong>Dal:</strong> {detail.law_branch}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-slate-100">
                    <strong>Tür:</strong> {detail.doc_subtype}
                  </span>
                  {detail.court_name && (
                    <span className="px-2.5 py-1 rounded-md bg-slate-100">
                      <strong>Mahkeme:</strong> {detail.court_name}
                    </span>
                  )}
                  {detail.case_number && (
                    <span className="px-2.5 py-1 rounded-md bg-slate-100">
                      <strong>Dosya No:</strong> {detail.case_number}
                    </span>
                  )}
                  {detail.source_author && (
                    <span className="px-2.5 py-1 rounded-md bg-slate-100">
                      <strong>Yazar:</strong> {detail.source_author}
                    </span>
                  )}
                  <span className="px-2.5 py-1 rounded-md bg-slate-50 text-slate-500">
                    Yükleyen: {detail.uploader_name || "-"} · {formatDateTR(detail.created_at)}
                  </span>
                </div>

                {statusMsg && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
                    {statusMsg}
                  </div>
                )}

                {!editing && (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => setDetailTab("text")}
                      className={`text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer ${
                        detailTab === "text" ? "bg-[#0b1628] text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      Tam Metin
                    </button>
                    <button
                      onClick={() => setDetailTab("chunks")}
                      className={`text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer ${
                        detailTab === "chunks" ? "bg-[#0b1628] text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      Bölüm / Madde / Sayfa Parçaları ({detail.chunks.length})
                    </button>
                  </div>
                )}
              </div>

              {/* İçerik veya Düzenleme Formu */}
              <div className="p-5 flex-1">
                {editing ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Belge Başlığı</label>
                        <input
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Hukuk Dalı</label>
                        <input
                          value={editBranch}
                          onChange={(e) => setEditBranch(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Alt Tür</label>
                        <input
                          value={editSubtype}
                          onChange={(e) => setEditSubtype(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Etiketler (virgülle)</label>
                        <input
                          value={editTags}
                          onChange={(e) => setEditTags(e.target.value)}
                          placeholder="zamanaşımı, ağır ceza, emsal"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Mahkeme / Makam</label>
                        <input
                          value={editCourt}
                          onChange={(e) => setEditCourt(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Dosya / Esas No veya Yazar</label>
                        <input
                          value={libraryType === "source" ? editAuthor : editCaseNo}
                          onChange={(e) =>
                            libraryType === "source" ? setEditAuthor(e.target.value) : setEditCaseNo(e.target.value)
                          }
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editConf}
                        onChange={(e) => setEditConf(e.target.checked)}
                      />
                      Gizli dosya olarak işaretle (yalnızca Yönetici ve yetkili avukatlar görebilir)
                    </label>

                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Belge Metni (.UDF çıktısı bu metinden üretilir)
                      </label>
                      <textarea
                        rows={16}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full p-3.5 rounded-xl border border-slate-300 text-sm font-serif leading-relaxed"
                      />
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setEditing(false)}
                        className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                      >
                        Vazgeç
                      </button>
                      <button
                        onClick={handleSaveEdit}
                        disabled={saving}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5 text-[#c59b49]" />
                        {saving ? "Kaydediliyor..." : "Değişiklikleri Kaydet"}
                      </button>
                    </div>
                  </div>
                ) : detailTab === "text" ? (
                  <pre className="whitespace-pre-wrap font-serif text-[14.5px] leading-7 text-slate-800 bg-slate-50/70 p-5 rounded-xl border border-slate-200/80 max-h-[640px] overflow-y-auto">
                    {detail.full_text || "(Metin çıkarılamadı)"}
                  </pre>
                ) : (
                  <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
                    {detail.chunks.map((ch) => (
                      <div key={ch.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/60">
                        <div className="flex items-center gap-2 mb-1.5">
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#0b1628] text-[#e2be74]">
                            {ch.article_ref || (ch.page_number ? `Sayfa ${ch.page_number}` : `Bölüm #${ch.chunk_index + 1}`)}
                          </span>
                          {ch.heading && <span className="text-xs font-semibold text-slate-700 truncate">{ch.heading}</span>}
                        </div>
                        <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">{ch.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
