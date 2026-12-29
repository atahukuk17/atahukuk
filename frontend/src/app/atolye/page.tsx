"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Archive,
  ArrowDownToLine,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardPaste,
  ClipboardPlus,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  History,
  Pin,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, DocumentSummary, downloadFile, formatDateTR } from "@/lib/api";

interface ClauseItem {
  id: string;
  title: string;
  category: string;
  law_branch: string;
  content: string;
  is_system: boolean;
}

interface DraftSummary {
  id: string;
  title: string;
  content: string;
  law_branch: string;
  doc_subtype: string;
  court_name: string;
  case_number: string;
  status: "draft" | "review" | "approved";
  version: number;
  review_note: string;
  author_name: string;
  updated_at: string;
  versions?: {
    id: string;
    version_number: number;
    title: string;
    content: string;
    note: string;
    saved_by_name: string;
    created_at: string;
  }[];
}

interface CitationItem {
  ref_tag: string;
  doc_id: string;
  title: string;
  library_type: string;
  source_category: string;
  law_branch: string;
  location_ref: string;
  excerpt: string;
}

interface CompiledPackage {
  compiled_prompt: string;
  char_count: number;
  estimated_tokens: number;
  citations: CitationItem[];
}

const TASK_PRESETS = [
  { id: "draft", label: "Yeni Taslak Yaz" },
  { id: "strengthen", label: "Kanun/Doktrinle Güçlendir" },
  { id: "counter", label: "Karşı İddiaya Cevap" },
  { id: "review", label: "Usul & Dil Denetimi" },
];

const INITIAL_DRAFT = `... MAHKEMESİ SAYIN HAKİMLİĞİNE

DAVACI / SANIK  : [Müvekkil Bilgileri]
VEKİLİ / MÜDAFİİ: Av. [Ad Soyad] - AtaHukuk
KARŞI TARAF     : [Karşı Taraf Bilgileri]

KONU            : [Dilekçe Konusu]

AÇIKLAMALAR     :
1. 

HUKUKİ NEDENLER : 

HUKUKİ DELİLLER : 

SONUÇ VE İSTEM  : Yukarıda arz ve izah olunan nedenlerle; ...
`;

function AtolyeInner() {
  const { user } = useAuth();
  const searchParams = useSearchParams();

  // Sol panel sekmeleri
  const [leftTab, setLeftTab] = useState<"context" | "clauses" | "drafts">("context");

  // Dual-RAG Kaynak kapsamı
  const [includePetitions, setIncludePetitions] = useState(true);
  const [sourceCats, setSourceCats] = useState<string[]>(["mevzuat", "doktrin", "makale", "ictihat"]);
  const [allDocs, setAllDocs] = useState<DocumentSummary[]>([]);
  const [pinnedDocIds, setPinnedDocIds] = useState<string[]>([]);
  const [pinFilter, setPinFilter] = useState("");

  // Hazır Hukuki Bloklar
  const [clauses, setClauses] = useState<ClauseItem[]>([]);
  const [showNewClause, setShowNewClause] = useState(false);
  const [newClauseTitle, setNewClauseTitle] = useState("");
  const [newClauseCat, setNewClauseCat] = useState("Ofis Blokları");
  const [newClauseContent, setNewClauseContent] = useState("");

  // Taslaklar & Editör
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [activeDraft, setActiveDraft] = useState<DraftSummary | null>(null);
  const [title, setTitle] = useState("Yeni Dilekçe Taslağı");
  const [lawBranch, setLawBranch] = useState("Genel");
  const [courtName, setCourtName] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [editorText, setEditorText] = useState(INITIAL_DRAFT);
  const [savingDraft, setSavingDraft] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [banner, setBanner] = useState("");

  // Sağ Panel — 3 Adımlı Pro / Antigravity Köprüsü
  const [taskPreset, setTaskPreset] = useState("draft");
  const [instruction, setInstruction] = useState("");
  const [compiling, setCompiling] = useState(false);
  const [pkg, setPkg] = useState<CompiledPackage | null>(null);
  const [copied, setCopied] = useState(false);
  const [showRawPrompt, setShowRawPrompt] = useState(false);
  const [aiResponseInput, setAiResponseInput] = useState("");
  const [bridgeError, setBridgeError] = useState("");

  const loadBootstrap = useCallback(async () => {
    try {
      const [cRes, dRes, docsRes] = await Promise.all([
        apiFetch<{ clauses: ClauseItem[] }>("/api/clauses"),
        apiFetch<{ drafts: DraftSummary[] }>("/api/drafts"),
        apiFetch<{ items: DocumentSummary[] }>("/api/documents?limit=200"),
      ]);
      setClauses(cRes.clauses);
      setDrafts(dRes.drafts);
      setAllDocs(docsRes.items);
    } catch {
      // yoksay
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    const refId = searchParams.get("ref");
    if (refId) {
      setPinnedDocIds((prev) => (prev.includes(refId) ? prev : [...prev, refId]));
    }
  }, [searchParams]);

  function toggleSourceCat(cat: string) {
    setSourceCats((prev) => (prev.includes(cat) ? prev.filter((x) => x !== cat) : [...prev, cat]));
  }

  function togglePin(docId: string) {
    setPinnedDocIds((prev) => (prev.includes(docId) ? prev.filter((x) => x !== docId) : [...prev, docId]));
  }

  function insertIntoEditor(textToInsert: string, replaceAll = false) {
    if (replaceAll) {
      setEditorText(textToInsert);
      setBanner("Metin editöre yerleştirildi.");
    } else {
      setEditorText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${textToInsert}` : textToInsert));
      setBanner("Metin editörün sonuna eklendi.");
    }
  }

  async function handleCompileBridge() {
    if (!instruction.trim()) {
      setBridgeError("Lütfen 1. adımda olay özetini veya talimatınızı yazın.");
      return;
    }
    setBridgeError("");
    setCompiling(true);
    setCopied(false);
    try {
      const res = await apiFetch<CompiledPackage>("/api/bridge/compile-prompt", {
        method: "POST",
        body: JSON.stringify({
          instruction: instruction.trim(),
          task_preset: taskPreset,
          draft_content: editorText,
          include_petitions: includePetitions,
          source_categories: sourceCats,
          pinned_doc_ids: pinnedDocIds,
        }),
      });
      setPkg(res);
      try {
        await navigator.clipboard.writeText(res.compiled_prompt);
        setCopied(true);
        setBanner(`Paket hazırlandı (${res.citations.length} kaynak/dilekçe eklendi) ve panoya kopyalandı!`);
      } catch {
        setBanner(`Paket hazırlandı (${res.citations.length} kaynak tarandı). 2. adımdan "Paketi Kopyala" butonuna basın.`);
      }
    } catch (err: any) {
      setBridgeError(err.message || "Paket hazırlanamadı.");
    } finally {
      setCompiling(false);
    }
  }

  async function handleCopyPackage() {
    if (!pkg) return;
    await navigator.clipboard.writeText(pkg.compiled_prompt);
    setCopied(true);
    setBanner("Hukuk paketi panoya kopyalandı — Gemini Pro veya Antigravity'ye yapıştırabilirsiniz.");
  }

  function handleApplyAiResponse(replaceAll: boolean) {
    const raw = aiResponseInput.trim();
    if (!raw) return;
    insertIntoEditor(raw, replaceAll);
    setAiResponseInput("");
    setBanner("Yanıt editöre aktarıldı. Artık tek tıkla .UDF veya .DOCX indirebilirsiniz.");
  }

  async function handleSaveDraft() {
    setSavingDraft(true);
    setBanner("");
    try {
      if (activeDraft) {
        const res = await apiFetch<{ draft: DraftSummary }>(`/api/drafts/${activeDraft.id}`, {
          method: "PUT",
          body: JSON.stringify({
            title,
            content: editorText,
            law_branch: lawBranch,
            court_name: courtName,
            case_number: caseNumber,
            note: `Atölye kaydı (v${activeDraft.version + 1})`,
          }),
        });
        setActiveDraft(res.draft);
        setBanner(`Taslak güncellendi (Sürüm v${res.draft.version}).`);
      } else {
        const res = await apiFetch<{ draft: DraftSummary }>("/api/drafts", {
          method: "POST",
          body: JSON.stringify({
            title,
            content: editorText,
            law_branch: lawBranch,
            court_name: courtName,
            case_number: caseNumber,
          }),
        });
        setActiveDraft(res.draft);
        setBanner("Yeni taslak kaydedildi (Sürüm v1).");
      }
      const dRes = await apiFetch<{ drafts: DraftSummary[] }>("/api/drafts");
      setDrafts(dRes.drafts);
    } catch (err: any) {
      setBanner(err.message || "Taslak kaydedilemedi.");
    } finally {
      setSavingDraft(false);
    }
  }

  async function openDraft(id: string) {
    try {
      const res = await apiFetch<{ draft: DraftSummary }>(`/api/drafts/${id}`);
      const d = res.draft;
      setActiveDraft(d);
      setTitle(d.title);
      setEditorText(d.content);
      setLawBranch(d.law_branch);
      setCourtName(d.court_name);
      setCaseNumber(d.case_number);
      setShowVersions(false);
      setBanner(`"${d.title}" (v${d.version}) yüklendi.`);
    } catch (err: any) {
      setBanner(err.message);
    }
  }

  async function changeDraftStatus(newStatus: "draft" | "review" | "approved") {
    if (!activeDraft) return;
    try {
      const res = await apiFetch<{ draft: DraftSummary }>(`/api/drafts/${activeDraft.id}/status`, {
        method: "POST",
        body: JSON.stringify({ status: newStatus }),
      });
      setActiveDraft(res.draft);
      const dRes = await apiFetch<{ drafts: DraftSummary[] }>("/api/drafts");
      setDrafts(dRes.drafts);
      setBanner(
        newStatus === "review"
          ? "Taslak onaya gönderildi."
          : newStatus === "approved"
          ? "Taslak onaylandı!"
          : "Taslak tekrar düzenleme moduna alındı."
      );
    } catch (err: any) {
      setBanner(err.message);
    }
  }

  async function handleArchiveToVault() {
    setBanner("");
    try {
      if (activeDraft) {
        const res = await apiFetch<{ document_id: string }>(`/api/drafts/${activeDraft.id}/archive`, {
          method: "POST",
        });
        setBanner(`Dilekçe .UDF olarak şifreli arşive aktarıldı! (Belge ID: ${res.document_id.slice(0, 8)})`);
      } else {
        await apiFetch("/api/documents/create-text", {
          method: "POST",
          body: JSON.stringify({
            title,
            content: editorText,
            library_type: "petition",
            law_branch: lawBranch,
            court_name: courtName,
            case_number: caseNumber,
            tags: [lawBranch, "pro-kopru"],
          }),
        });
        setBanner("Dilekçe doğrudan .UDF olarak şifreli arşive kaydedildi.");
      }
    } catch (err: any) {
      setBanner(err.message || "Arşive aktarılamadı.");
    }
  }

  async function handleCreateClause(e: React.FormEvent) {
    e.preventDefault();
    if (!newClauseTitle.trim() || !newClauseContent.trim()) return;
    try {
      await apiFetch("/api/clauses", {
        method: "POST",
        body: JSON.stringify({
          title: newClauseTitle,
          category: newClauseCat,
          law_branch: lawBranch,
          content: newClauseContent,
        }),
      });
      setNewClauseTitle("");
      setNewClauseContent("");
      setShowNewClause(false);
      const cRes = await apiFetch<{ clauses: ClauseItem[] }>("/api/clauses");
      setClauses(cRes.clauses);
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleDeleteClause(id: string) {
    try {
      await apiFetch(`/api/clauses/${id}`, { method: "DELETE" });
      setClauses((prev) => prev.filter((c) => c.id !== id));
    } catch (err: any) {
      alert(err.message);
    }
  }

  const filteredDocsForPin = allDocs.filter((d) =>
    !pinFilter.trim() ? true : d.title.toLowerCase().includes(pinFilter.toLowerCase())
  );

  return (
    <div className="h-[calc(100vh)] flex flex-col bg-[#f7f8fa]">
      {/* Üst Başlık Barı */}
      <div className="bg-white border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#0b1628] text-[#c59b49] flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-slate-900 truncate">Dilekçe Atölyesi & Pro Köprü</h1>
              {activeDraft && (
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    activeDraft.status === "approved"
                      ? "bg-emerald-100 text-emerald-800"
                      : activeDraft.status === "review"
                      ? "bg-amber-100 text-amber-900"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  v{activeDraft.version} ·{" "}
                  {activeDraft.status === "approved"
                    ? "Onaylandı"
                    : activeDraft.status === "review"
                    ? "Onay Bekliyor"
                    : "Taslak"}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Arşiv & Kaynakları Topla → Gemini Pro / Antigravity ile Yaz → Tek Tıkla .UDF İndir
            </p>
          </div>
        </div>

        {/* Üst Eylemler */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleSaveDraft}
            disabled={savingDraft}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-slate-600" />
            {savingDraft ? "Kaydediliyor..." : activeDraft ? "Yeni Sürüm Kaydet" : "Taslak Kaydet"}
          </button>

          {activeDraft && activeDraft.status === "draft" && (
            <button
              onClick={() => changeDraftStatus("review")}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold cursor-pointer"
            >
              Onaya Gönder
            </button>
          )}
          {activeDraft && activeDraft.status !== "approved" && user?.role !== "intern" && (
            <button
              onClick={() => changeDraftStatus("approved")}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Onayla
            </button>
          )}

          <button
            onClick={handleArchiveToVault}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#c59b49] hover:bg-[#b58c3c] text-[#0b1628] text-xs font-bold cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" /> Arşive (.UDF)
          </button>

          <button
            onClick={() => downloadFile("/api/documents/export-udf", `${title}.udf`, "POST", { title, content: editorText })}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-semibold cursor-pointer"
          >
            <FileCheck2 className="w-3.5 h-3.5 text-[#c59b49]" /> .UDF İndir
          </button>

          <button
            onClick={() => downloadFile("/api/documents/export-docx", `${title}.docx`, "POST", { title, content: editorText })}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> .DOCX
          </button>
        </div>
      </div>

      {banner && (
        <div className="px-5 py-2 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-900 flex items-center justify-between">
          <span>{banner}</span>
          <button onClick={() => setBanner("")} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3 Panelli Çalışma Alanı */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
        {/* 1. SOL PANEL: Kaynak Havuzları, Hazır Bloklar & Taslaklar */}
        <div className="lg:col-span-3 border-r border-slate-200 bg-white flex flex-col min-h-0">
          <div className="grid grid-cols-3 border-b border-slate-200 text-[11px] font-bold">
            {[
              { id: "context", label: "Kaynaklar" },
              { id: "clauses", label: "Hukuki Bloklar" },
              { id: "drafts", label: `Taslaklar (${drafts.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setLeftTab(t.id as any)}
                className={`py-2.5 px-1 text-center border-b-2 transition-colors cursor-pointer ${
                  leftTab === t.id
                    ? "border-[#0b1628] text-[#0b1628] bg-slate-50"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {leftTab === "context" && (
              <>
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-800">Taranacak Havuzlar (Dual-RAG)</div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 p-2 rounded-lg hover:bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includePetitions}
                      onChange={(e) => setIncludePetitions(e.target.checked)}
                    />
                    <FileText className="w-3.5 h-3.5 text-[#c59b49]" />
                    <span>Ofis Dilekçe Arşivi</span>
                  </label>
                  {[
                    { key: "mevzuat", label: "Mevzuat / Kanunlar (TCK, CMK...)" },
                    { key: "doktrin", label: "Doktrin Kitapları & Şerhler" },
                    { key: "makale", label: "Akademik Makaleler" },
                    { key: "ictihat", label: "Doğrulanmış Emsal Kararlar" },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2 text-xs text-slate-700 p-2 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={sourceCats.includes(item.key)}
                        onChange={() => toggleSourceCat(item.key)}
                      />
                      <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 flex items-center gap-1">
                      <Pin className="w-3.5 h-3.5 text-[#c59b49]" /> Sabitlenen Belgeler ({pinnedDocIds.length})
                    </span>
                    {pinnedDocIds.length > 0 && (
                      <button
                        onClick={() => setPinnedDocIds([])}
                        className="text-[10px] text-red-600 hover:underline cursor-pointer"
                      >
                        Temizle
                      </button>
                    )}
                  </div>
                  <input
                    value={pinFilter}
                    onChange={(e) => setPinFilter(e.target.value)}
                    placeholder="Belge veya kanun ara ve sabitle..."
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                  />
                  <div className="max-h-72 overflow-y-auto space-y-1">
                    {filteredDocsForPin.slice(0, 30).map((d) => {
                      const pinned = pinnedDocIds.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          onClick={() => togglePin(d.id)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            pinned
                              ? "bg-[#0b1628] text-white"
                              : "bg-slate-50 hover:bg-slate-100 text-slate-700"
                          }`}
                        >
                          <span className="truncate">{d.title}</span>
                          <span className="shrink-0 text-[9px] uppercase opacity-75">
                            {d.library_type === "source" ? "Kaynak" : "Dilekçe"}
                          </span>
                        </button>
                      );
                    })}
                    {allDocs.length === 0 && (
                      <p className="text-[11px] text-slate-400">Henüz yüklenmiş belge yok.</p>
                    )}
                  </div>
                </div>
              </>
            )}

            {leftTab === "clauses" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">Hazır Hukuki Bloklar</span>
                  <button
                    onClick={() => setShowNewClause((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0b1628] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Yeni Blok
                  </button>
                </div>

                {showNewClause && (
                  <form onSubmit={handleCreateClause} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <input
                      required
                      value={newClauseTitle}
                      onChange={(e) => setNewClauseTitle(e.target.value)}
                      placeholder="Blok başlığı (ör. Adli Yardım Talebi)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                    <input
                      value={newClauseCat}
                      onChange={(e) => setNewClauseCat(e.target.value)}
                      placeholder="Kategori"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                    <textarea
                      required
                      rows={4}
                      value={newClauseContent}
                      onChange={(e) => setNewClauseContent(e.target.value)}
                      placeholder="Hukuki paragraf metni..."
                      className="w-full p-2 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                    <button
                      type="submit"
                      className="w-full py-1.5 rounded-lg bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
                    >
                      Bloğu Kaydet
                    </button>
                  </form>
                )}

                {clauses.map((c) => (
                  <div key={c.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900">{c.title}</div>
                        <div className="text-[10px] text-slate-500">{c.category}</div>
                      </div>
                      {!c.is_system && (
                        <button
                          onClick={() => handleDeleteClause(c.id)}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-3 leading-relaxed">{c.content}</p>
                    <button
                      onClick={() => insertIntoEditor(c.content, false)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0b1628] hover:text-[#c59b49] cursor-pointer"
                    >
                      <ClipboardPlus className="w-3.5 h-3.5" /> Editöre Ekle
                    </button>
                  </div>
                ))}
              </div>
            )}

            {leftTab === "drafts" && (
              <div className="space-y-2.5">
                <button
                  onClick={() => {
                    setActiveDraft(null);
                    setTitle("Yeni Dilekçe Taslağı");
                    setEditorText(INITIAL_DRAFT);
                    setCourtName("");
                    setCaseNumber("");
                  }}
                  className="w-full py-2 rounded-xl border border-dashed border-slate-300 text-xs font-semibold text-slate-700 hover:border-[#0b1628] cursor-pointer"
                >
                  + Boş Yeni Taslak Başlat
                </button>
                {drafts.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => openDraft(d.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                      activeDraft?.id === d.id
                        ? "bg-[#0b1628] text-white border-[#0b1628]"
                        : "bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate">{d.title}</span>
                      <span className="text-[10px] font-mono opacity-80">v{d.version}</span>
                    </div>
                    <div className="flex items-center justify-between mt-1 text-[10px] opacity-80">
                      <span>{d.author_name}</span>
                      <span>
                        {d.status === "approved"
                          ? "Onaylandı"
                          : d.status === "review"
                          ? "Onay Bekliyor"
                          : "Taslak"}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 2. ORTA PANEL: UYAP-Uyumlu Dilekçe Editörü */}
        <div className="lg:col-span-5 flex flex-col min-h-0 bg-[#f7f8fa] p-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3 grid grid-cols-2 gap-2.5 shrink-0">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Dilekçe Başlığı"
              className="col-span-2 px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-semibold text-slate-900"
            />
            <input
              value={lawBranch}
              onChange={(e) => setLawBranch(e.target.value)}
              placeholder="Hukuk Dalı (Ceza, İş, Aile...)"
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
            />
            <input
              value={courtName}
              onChange={(e) => setCourtName(e.target.value)}
              placeholder="Mahkeme / Makam"
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
            />
          </div>

          {activeDraft?.versions && activeDraft.versions.length > 1 && (
            <div className="flex items-center justify-between px-1 shrink-0">
              <button
                onClick={() => setShowVersions((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-[#0b1628] cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                Sürüm Geçmişi ({activeDraft.versions.length})
              </button>
            </div>
          )}

          {showVersions && activeDraft?.versions && (
            <div className="bg-white rounded-xl border border-slate-200 p-2.5 max-h-36 overflow-y-auto space-y-1 shrink-0">
              {activeDraft.versions.map((v) => (
                <div key={v.id} className="flex items-center justify-between text-[11px] px-2 py-1 hover:bg-slate-50 rounded">
                  <span>
                    <strong>v{v.version_number}</strong> · {v.note} · {v.saved_by_name} ({formatDateTR(v.created_at)})
                  </span>
                  <button
                    onClick={() => {
                      setEditorText(v.content);
                      setTitle(v.title);
                      setShowVersions(false);
                    }}
                    className="text-[#0b1628] font-semibold hover:underline cursor-pointer"
                  >
                    Geri Yükle
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex-1 min-h-0 bg-white rounded-xl border border-slate-200 shadow-2xs flex flex-col">
            <textarea
              value={editorText}
              onChange={(e) => setEditorText(e.target.value)}
              className="flex-1 w-full p-5 rounded-xl font-serif text-[14.5px] leading-7 text-slate-900 resize-none focus:outline-none"
              placeholder="Dilekçe metniniz burada oluşur. Sağdaki Pro Köprü'den 3. adımda aktardığınız yanıt doğrudan buraya yerleşir ve tek tıkla .UDF indirilebilir..."
            />
          </div>
        </div>

        {/* 3. SAĞ PANEL: 3 ADIMLI GEMINI PRO / ANTIGRAVITY KÖPRÜSÜ */}
        <div className="lg:col-span-4 border-l border-slate-200 bg-white flex flex-col min-h-0 overflow-y-auto">
          <div className="p-4 border-b border-slate-200 bg-[#0b1628] text-white shrink-0">
            <div className="text-xs font-bold text-[#e8c67c] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" /> Gemini Pro / Antigravity Köprüsü
            </div>
            <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
              Mevcut Pro aboneliğinizle ek ücret ödemeden, ofis dilekçelerinizi ve kaynak kütüphanenizi tek tıkla yapay zekaya aktarın.
            </p>
          </div>

          <div className="p-4 space-y-5">
            {bridgeError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{bridgeError}</div>
            )}

            {/* ADIM 1 */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-[#0b1628] text-[#e8c67c] text-[11px] font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="text-xs font-bold text-slate-900">Görev Seç & Olay Özetini Yaz</span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {TASK_PRESETS.map((tp) => (
                  <button
                    key={tp.id}
                    type="button"
                    onClick={() => setTaskPreset(tp.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                      taskPreset === tp.id
                        ? "bg-[#0b1628] text-white border-[#0b1628]"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {tp.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={4}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="Ör. Müvekkil Ahmet Yılmaz hakkında TCK 86 kasten yaralama iddiasıyla açılan davada meşru müdafaa savunması ve beraat talepli dilekçe hazırla..."
                className="w-full p-3 rounded-xl border border-slate-300 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />

              <button
                type="button"
                onClick={handleCompileBridge}
                disabled={compiling}
                className="w-full py-2.5 px-4 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4 text-[#c59b49]" />
                {compiling ? "Arşiv & Kaynaklar Taranıyor..." : "1. Arşivi Tara & Paketi Hazırla"}
              </button>
            </div>

            {/* ADIM 2 */}
            {pkg && (
              <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-[#c59b49] text-[#0b1628] text-[11px] font-bold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <span className="text-xs font-bold text-slate-900">Paketi Kopyala & Pro'ya Yapıştır</span>
                  </div>
                  <span className="text-[10px] font-semibold text-slate-600">
                    ~{pkg.estimated_tokens.toLocaleString("tr-TR")} token
                  </span>
                </div>

                <div className="text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-white border border-amber-200 text-slate-700 font-semibold">
                    {pkg.citations.length} ofis belgesi / kanun maddesi pakete eklendi
                  </span>
                </div>

                {pkg.citations.length > 0 && (
                  <div className="space-y-1 max-h-36 overflow-y-auto">
                    {pkg.citations.map((c, idx) => (
                      <Link
                        key={idx}
                        href={`${c.library_type === "source" ? "/kaynaklar" : "/dilekceler"}?doc=${c.doc_id}`}
                        target="_blank"
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-amber-200/80 hover:border-[#0b1628] text-[11px]"
                      >
                        <span className="font-semibold text-slate-800 truncate">
                          {c.ref_tag} {c.title}
                        </span>
                        <span className="shrink-0 text-[10px] font-bold text-amber-900">{c.location_ref}</span>
                      </Link>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopyPackage}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-bold cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-[#c59b49]" />}
                    {copied ? "Kopyalandı!" : "Paketi Kopyala"}
                  </button>
                  <a
                    href="https://gemini.google.com/app"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold"
                  >
                    Gemini Pro Aç <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <div className="text-[10px] text-slate-600 leading-relaxed">
                  Kopyaladığınız paketi doğrudan <strong>Antigravity sohbetine</strong> veya <strong>Gemini Pro</strong> ekranına <kbd className="px-1 py-0.5 bg-white border rounded">Ctrl+V</kbd> ile yapıştırın.
                </div>

                <button
                  type="button"
                  onClick={() => setShowRawPrompt((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  {showRawPrompt ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showRawPrompt ? "Paket Önizlemesini Gizle" : "Hazırlanan Paketi İncele"}
                </button>

                {showRawPrompt && (
                  <pre className="p-2.5 rounded-lg bg-white border border-slate-200 text-[10px] max-h-40 overflow-y-auto whitespace-pre-wrap text-slate-700">
                    {pkg.compiled_prompt}
                  </pre>
                )}
              </div>
            )}

            {/* ADIM 3 */}
            <div className="space-y-2.5 pt-2 border-t border-slate-200">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <span className="text-xs font-bold text-slate-900">AI Yanıtını Editöre Aktar</span>
              </div>

              <textarea
                rows={6}
                value={aiResponseInput}
                onChange={(e) => setAiResponseInput(e.target.value)}
                placeholder="Gemini Pro veya Antigravity'nin ürettiği dilekçeyi buraya yapıştırın (Ctrl+V) ve tek tıkla editöre aktarıp .UDF indirin..."
                className="w-full p-3 rounded-xl border border-slate-300 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-700"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!aiResponseInput.trim()}
                  onClick={() => handleApplyAiResponse(true)}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  <ArrowDownToLine className="w-3.5 h-3.5" /> Editöre Yerleştir
                </button>
                <button
                  type="button"
                  disabled={!aiResponseInput.trim()}
                  onClick={() => handleApplyAiResponse(false)}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" /> Sona Ekle
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AtolyePage() {
  return (
    <AppShell>
      <Suspense fallback={<div className="p-8 text-sm text-slate-500">Dilekçe Atölyesi yükleniyor...</div>}>
        <AtolyeInner />
      </Suspense>
    </AppShell>
  );
}
