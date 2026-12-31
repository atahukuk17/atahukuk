"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  BrainCircuit,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  Globe,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, downloadFile, getAccessToken } from "@/lib/api";

interface AgentStatus {
  langgraph_ready: boolean;
  vector_store: string;
  web_search_mode: string;
  llm_mode: string;
}

interface StreamStep {
  node: string;
  label: string;
  summary: string;
}

interface BozmaWarning {
  id: string;
  title: string;
  statute: string;
  severity: "yuksek" | "orta";
  branch: string;
  matched_signals: string[];
  reason: string;
}

interface AgentResult {
  sanitized_query: string;
  privacy_masked_counts: Record<string, number>;
  detected_statutes: [string, string][];
  bozma_warnings: BozmaWarning[];
  selected_refs: any[];
  filtered_out_refs: any[];
  web_queries: string[];
  web_findings: any[];
  reasoning_notes: string;
  draft_petition: string;
  pro_bridge_prompt: string;
  citation_audit: {
    is_safe: boolean;
    verified_numbers: string[];
    unverified_numbers: string[];
    source_list: { tag: string; title: string; location_ref: string; library_type: string; doc_id: string }[];
    warning_message: string;
  };
}

const ROLE_PRESETS = [
  "Davalı / Karşı Davacı",
  "Davacı / Karşı Davalı",
  "Sanık Müdafii",
  "Müşteki / Katılan Vekili",
  "İstinaf Eden",
];

export default function LegalAgentPage() {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [caseFacts, setCaseFacts] = useState("");
  const [lawBranch, setLawBranch] = useState("Genel");
  const [clientRole, setClientRole] = useState("Davalı / Karşı Davacı");
  const [goal, setGoal] = useState<
    "bozma_analizi" | "istinaf_dilekcesi" | "temyiz_dilekcesi" | "dilekce_taslagi" | "karsi_analiz"
  >("bozma_analizi");
  const [useWebSearch, setUseWebSearch] = useState(true);
  const [extraNames, setExtraNames] = useState("");

  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<StreamStep[]>([]);
  const [result, setResult] = useState<AgentResult | null>(null);
  const [activeTab, setActiveTab] = useState<"bozma" | "refs" | "bridge" | "draft">("bozma");
  const [draftText, setDraftText] = useState("");
  const [bridgeText, setBridgeText] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch<AgentStatus>("/api/legal-agent/status")
      .then(setStatus)
      .catch(() => {});
  }, []);

  async function handleRunStream(e: React.FormEvent) {
    e.preventDefault();
    if (caseFacts.trim().length < 10) {
      setError("Lütfen en az 10 karakterlik olay özeti veya mahkeme gerekçeli kararı yapıştırın.");
      return;
    }
    setError("");
    setRunning(true);
    setSteps([]);
    setResult(null);
    setCopied(false);

    const payload = {
      case_facts: caseFacts.trim(),
      law_branch: lawBranch,
      client_role: clientRole.trim() || "Müvekkil",
      goal,
      use_web_search: useWebSearch,
      include_petitions: true,
      source_categories: ["mevzuat", "doktrin", "makale", "ictihat"],
      extra_mask_names: extraNames.split(",").map((s) => s.trim()).filter(Boolean),
    };

    try {
      const publicApiBase = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
      let streamUrl = "/api/legal-agent/stream";
      if (publicApiBase) {
        streamUrl = `${publicApiBase}/api/legal-agent/stream`;
      } else if (typeof window !== "undefined" && window.location.port === "3000") {
        streamUrl = `http://${window.location.hostname || "127.0.0.1"}:8000/api/legal-agent/stream`;
      }

      const token = getAccessToken();
      const resp = await fetch(streamUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      if (!resp.ok || !resp.body) {
        const fallback = await apiFetch<AgentResult>("/api/legal-agent/run", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setResult(fallback);
        setDraftText(fallback.draft_petition || "");
        setBridgeText(fallback.pro_bridge_prompt || "");
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const ev of events) {
          const line = ev.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const parsed = JSON.parse(line.slice(6));
          if (parsed.type === "step") {
            setSteps((prev) => [...prev, { node: parsed.node, label: parsed.label, summary: parsed.summary }]);
          } else if (parsed.type === "complete") {
            setResult(parsed.result);
            setDraftText(parsed.result.draft_petition || "");
            setBridgeText(parsed.result.pro_bridge_prompt || "");
          } else if (parsed.type === "error") {
            setError(parsed.message || "Ajan çalıştırılırken hata oluştu.");
          }
        }
      }
    } catch (err: any) {
      setError(err.message || "Ajan bağlantısı başarısız.");
    } finally {
      setRunning(false);
    }
  }

  async function copyBridgePrompt() {
    const txt = bridgeText || result?.pro_bridge_prompt;
    if (!txt) return;
    await navigator.clipboard.writeText(txt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  const liveWebCount = (result?.web_findings || []).filter((w) => w.is_live).length;

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-5">
        {/* Üst Başlık ve Sistem Durumu */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
              <BrainCircuit className="w-5 h-5 text-[#c59b49] shrink-0" />
              Akıl Yürüten Hukuk Asistanı (LangGraph)
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Uzun gerekçeli kararları (250.000 karaktere kadar) yapıştırın: bozma sebeplerini çıkarır, <strong>canlı anonim web aramasıyla benzer kararları karşılaştırır</strong> ve ekstra ekleme gerektirmeyen müvekkil lehine Pro Köprü paketi üretir.
            </p>
          </div>
          {status && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold">
                Depo: {status.vector_store}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 font-semibold">
                Web: {status.web_search_mode}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 font-semibold">
                Mod: {status.llm_mode}
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Sol Giriş Formu */}
          <form onSubmit={handleRunStream} className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="text-sm font-bold text-slate-900">Olay Özeti veya Gerekçeli Karar</div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">İstenen Çıktı / Hedef</label>
                <select
                  value={goal}
                  onChange={(e) => setGoal(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white font-semibold"
                >
                  <option value="bozma_analizi">Bozma Sebebi Analizi + Dilekçe</option>
                  <option value="istinaf_dilekcesi">İstinaf Başvuru Dilekçesi</option>
                  <option value="temyiz_dilekcesi">Temyiz Dilekçesi (Yargıtay)</option>
                  <option value="dilekce_taslagi">Dava / Savunma Dilekçesi</option>
                  <option value="karsi_analiz">Karşı Taraf İddialarını Çürüt</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Hukuk Dalı</label>
                <select
                  value={lawBranch}
                  onChange={(e) => setLawBranch(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option>Genel</option>
                  <option>Aile Hukuku</option>
                  <option>Ceza Hukuku</option>
                  <option>İş Hukuku</option>
                  <option>Ticaret Hukuku</option>
                  <option>İcra ve İflas Hukuku</option>
                  <option>İdare Hukuku</option>
                  <option>Gayrimenkul / Kira Hukuku</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-600">
                Müvekkil Konumu (Prompt yalnızca bu tarafın lehine kurgulanır)
              </label>
              <input
                value={clientRole}
                onChange={(e) => setClientRole(e.target.value)}
                placeholder="Ör. Davalı / Karşı Davacı (Kadın Eş)"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium"
              />
              <div className="flex flex-wrap gap-1.5">
                {ROLE_PRESETS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setClientRole(r)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                      clientRole === r
                        ? "bg-[#0b1628] text-white border-[#0b1628]"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Web Sorgusunda Gizlenecek İsimler (Opsiyonel)
              </label>
              <input
                value={extraNames}
                onChange={(e) => setExtraNames(e.target.value)}
                placeholder="Taraf adları (TC ve dosya no otomatik gizlenir)"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-600">
                  Olayı veya Mahkeme Gerekçeli Kararını Yapıştırın
                </label>
                <span className="text-[11px] text-slate-400">
                  {caseFacts.length.toLocaleString("tr-TR")} / 250.000
                </span>
              </div>
              <textarea
                required
                rows={9}
                value={caseFacts}
                onChange={(e) => setCaseFacts(e.target.value)}
                placeholder="Gerekçeli kararın tamamını, bilirkişi raporunu veya olay özetini doğrudan buraya yapıştırabilirsiniz..."
                className="w-full p-3.5 rounded-xl border border-slate-300 text-xs leading-relaxed"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={useWebSearch}
                onChange={(e) => setUseWebSearch(e.target.checked)}
              />
              <Globe className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>Canlı anonim web aramasıyla benzer Yargıtay kararlarını bul ve olayla karşılaştır</span>
            </label>

            {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

            <button
              type="submit"
              disabled={running}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {running ? <Loader2 className="w-4 h-4 animate-spin text-[#c59b49]" /> : <BrainCircuit className="w-4 h-4 text-[#c59b49]" />}
              {running ? "LangGraph Ajanı & Web Karşılaştırması Çalışıyor..." : "Analiz Et, Web'de Karşılaştır & Pro Köprü Üret"}
            </button>

            {steps.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-1.5">
                <div className="text-[11px] font-bold text-slate-600">Canlı Ajan Akışı (SSE):</div>
                {steps.map((s, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-[11px] bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200/70">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-slate-800">{s.label}</div>
                      {s.summary && <div className="text-slate-500">{s.summary}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* Sağ Sonuç Paneli */}
          <div className="lg:col-span-7 space-y-4">
            {!result ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-12 text-center space-y-2.5">
                <BrainCircuit className="w-10 h-10 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-slate-700">6 Adımlı Akıl Yürüten Hukuk Asistanı & Pro Köprü</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  Gerekçeli kararın tamamını sol tarafa yapıştırıp müvekkil konumunuzu seçin. Sistem bozma/istinaf sebeplerini çıkarır,
                  canlı anonim web aramasıyla benzer kararları olayla karşılaştırır ve <strong>ekstra tek kelime eklemeden</strong> kullanacağınız
                  Altın Standart Pro Köprü paketini hazırlar.
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                {/* Atıf Güvenliği & Tek Tık Pro Köprü Bandı */}
                <div
                  className={`px-4 sm:px-5 py-3 border-b text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
                    result.citation_audit.is_safe
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-red-50 border-red-200 text-red-800"
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    {result.citation_audit.is_safe ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                    {result.citation_audit.warning_message}
                  </span>
                  <button
                    onClick={copyBridgePrompt}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-bold cursor-pointer shadow-xs"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-[#c59b49]" />}
                    {copied ? "Altın Pro Paketi Kopyalandı!" : "Hazır Pro Köprü Paketini Kopyala"}
                  </button>
                </div>

                {/* Sekmeler */}
                <div className="flex flex-wrap border-b border-slate-200 bg-slate-50 px-3 sm:px-4 pt-2 gap-1 text-xs font-bold">
                  {[
                    { id: "bozma", label: `Bozma / Hata (${result.bozma_warnings.length})` },
                    { id: "refs", label: `Web Karşılaştırma & Arşiv (${liveWebCount} Web · ${result.selected_refs.length} Arşiv)` },
                    { id: "bridge", label: "Hazır Pro Köprü Paketi" },
                    { id: "draft", label: "Hızlı Taslak & .UDF" },
                  ].map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setActiveTab(t.id as any)}
                      className={`px-3 sm:px-4 py-2 rounded-t-lg border-b-2 cursor-pointer ${
                        activeTab === t.id
                          ? "bg-white border-[#0b1628] text-[#0b1628]"
                          : "border-transparent text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="p-4 sm:p-5 space-y-4">
                  {/* SEKME 1: BOZMA SEBEPLERİ */}
                  {activeTab === "bozma" && (
                    <div className="space-y-4">
                      {result.bozma_warnings.length === 0 ? (
                        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                          Otomatik kural tetikleyicisi eşleşmedi; <strong>Hazır Pro Köprü Paketini Kopyala</strong> butonuyla tüm bağlamı tek tıkla Gemini Pro / Antigravity'ye aktarabilirsiniz.
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {result.bozma_warnings.map((w) => (
                            <div
                              key={w.id}
                              className={`p-4 rounded-xl border space-y-1.5 ${
                                w.severity === "yuksek"
                                  ? "bg-red-50/60 border-red-200"
                                  : "bg-amber-50/60 border-amber-200"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                                  <AlertTriangle className={`w-4 h-4 shrink-0 ${w.severity === "yuksek" ? "text-red-600" : "text-amber-600"}`} />
                                  {w.title}
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-slate-300 text-slate-800">
                                  {w.statute}
                                </span>
                              </div>
                              <p className="text-xs text-slate-700 leading-relaxed">{w.reason}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#c59b49]" /> Akıl Yürütme & Karşılaştırma Özeti
                        </div>
                        <pre className="whitespace-pre-wrap text-xs text-slate-700 font-sans leading-relaxed">
                          {result.reasoning_notes}
                        </pre>
                      </div>
                    </div>
                  )}

                  {/* SEKME 2: WEB KARŞILAŞTIRMA & YEREL ARŞİV */}
                  {activeTab === "refs" && (
                    <div className="space-y-4">
                      <div>
                        <div className="text-xs font-bold text-slate-800 mb-2 flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-blue-600" /> Canlı Web Benzer Karar Karşılaştırması & Portal Sorguları ({result.web_findings.length})
                        </div>
                        <div className="space-y-2.5">
                          {result.web_findings.map((w, idx) => (
                            <div
                              key={idx}
                              className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                                w.is_live
                                  ? "bg-blue-50/40 border-blue-200"
                                  : "bg-slate-50 border-slate-200"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-slate-900">{w.title}</span>
                                <div className="flex items-center gap-2 shrink-0">
                                  {w.is_live && typeof w.relevance_score === "number" && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-900">
                                      Uyum: {w.relevance_score}
                                    </span>
                                  )}
                                  {w.url && (
                                    <a
                                      href={w.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                                    >
                                      Kaynağı Aç <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                              </div>
                              {w.extracted_case_numbers?.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {w.extracted_case_numbers.map((num: string, ni: number) => (
                                    <span key={ni} className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-950">
                                      Karar No: {num}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {w.comparison_note && (
                                <div className="text-[11px] font-semibold text-[#0b1628] bg-white/80 px-2.5 py-1 rounded border border-blue-100">
                                  {w.comparison_note}
                                </div>
                              )}
                              <p className="text-slate-600 leading-relaxed">{w.snippet}</p>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-200">
                        <div className="text-xs font-bold text-slate-800 mb-2">
                          Seçilmiş Yerel Ofis Arşivi, Kanun & Doğrulanmış Emsaller ({result.selected_refs.length})
                        </div>
                        {result.selected_refs.length === 0 ? (
                          <p className="text-xs text-slate-500">Yerel arşivde yüksek puanlı eşleşme bulunamadı.</p>
                        ) : (
                          <div className="space-y-2">
                            {result.selected_refs.map((r, idx) => (
                              <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-bold text-[#0b1628]">
                                    {r.tag} {r.title}
                                  </span>
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-900">
                                    {r.location_ref} · Skor: {r.score}
                                  </span>
                                </div>
                                {r.flags?.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {r.flags.map((f: string, fi: number) => (
                                      <span key={fi} className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-100 text-red-700">
                                        {f}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <p className="text-slate-600 leading-relaxed">{r.excerpt}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* SEKME 3: ALTIN STANDART PRO KÖPRÜ PAKETİ */}
                  {activeTab === "bridge" && (
                    <div className="space-y-3">
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold">Ekstra Ekleme Gerektirmeyen Hazır Hukuk Promptu</div>
                          <div className="text-[11px] text-amber-900 mt-0.5">
                            Tarafınız (<strong>{clientRole}</strong>) lehine, resmi Türk hukuk dilinde, bozma sebepleri + web karşılaştırması + tam karar metni gömülüdür. Kopyalayıp doğrudan Gemini Pro veya Antigravity&apos;ye yapıştırın.
                          </div>
                        </div>
                        <button
                          onClick={copyBridgePrompt}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0b1628] text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-[#c59b49]" />}
                          {copied ? "Kopyalandı!" : "Tüm Paketi Kopyala"}
                        </button>
                      </div>
                      <textarea
                        rows={18}
                        value={bridgeText}
                        onChange={(e) => setBridgeText(e.target.value)}
                        className="w-full p-4 rounded-xl border border-slate-300 font-mono text-xs leading-6 text-slate-800 bg-slate-50/50"
                      />
                    </div>
                  )}

                  {/* SEKME 4: DİLEKÇE TASLAĞI & .UDF */}
                  {activeTab === "draft" && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">Derlenen Dilekçe Taslağı</span>
                        <div className="flex flex-wrap gap-2">
                          <button
                            onClick={() =>
                              downloadFile("/api/documents/export-udf", "AtaHukuk_Dilekce.udf", "POST", {
                                title: "AtaHukuk_Dilekce",
                                content: draftText,
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
                          >
                            <FileCheck2 className="w-3.5 h-3.5 text-[#c59b49]" /> .UDF İndir
                          </button>
                          <button
                            onClick={() =>
                              downloadFile("/api/documents/export-docx", "AtaHukuk_Dilekce.docx", "POST", {
                                title: "AtaHukuk_Dilekce",
                                content: draftText,
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" /> .DOCX
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={18}
                        value={draftText}
                        onChange={(e) => setDraftText(e.target.value)}
                        className="w-full p-4 rounded-xl border border-slate-300 font-serif text-sm leading-7 text-slate-900"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
