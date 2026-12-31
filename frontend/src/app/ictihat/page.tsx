"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  Gavel,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/lib/api";

interface PrecedentItem {
  id: string;
  court_type: string;
  chamber: string;
  esas_no: string;
  karar_no: string;
  karar_tarihi: string;
  law_branch: string;
  subject_summary: string;
  snippet: string;
  full_text: string;
  client_side: "lehe" | "aleyhe" | "notr";
  source_origin: string;
  is_verified: boolean;
  tags: string[];
  match_score?: number;
}

interface PortalQuery {
  portal: string;
  url: string;
  query: string;
  tip: string;
}

export default function IctihatPage() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<"research" | "pool">("research");

  // Araştırma sekmesi
  const [caseSummary, setCaseSummary] = useState("");
  const [lawBranch, setLawBranch] = useState("Genel");
  const [clientRole, setClientRole] = useState("Davacı / Müvekkil");
  const [candidateTexts, setCandidateTexts] = useState("");
  const [researching, setResearching] = useState(false);
  const [portalQueries, setPortalQueries] = useState<PortalQuery[]>([]);
  const [matchedPrecs, setMatchedPrecs] = useState<PrecedentItem[]>([]);
  const [analysisPrompt, setAnalysisPrompt] = useState("");
  const [copiedKey, setCopiedKey] = useState("");

  // Havuz sekmesi
  const [pool, setPool] = useState<PrecedentItem[]>([]);
  const [poolSearch, setPoolSearch] = useState("");
  const [selectedPrec, setSelectedPrec] = useState<PrecedentItem | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  const [newText, setNewText] = useState("");
  const [newCourt, setNewCourt] = useState("Yargıtay");
  const [newChamber, setNewChamber] = useState("");
  const [newEsas, setNewEsas] = useState("");
  const [newKarar, setNewKarar] = useState("");
  const [newTarih, setNewTarih] = useState("");
  const [newBranch, setNewBranch] = useState("");
  const [newSide, setNewSide] = useState<"lehe" | "aleyhe" | "notr">("lehe");
  const [newTags, setNewTags] = useState("");
  const [msg, setMsg] = useState("");

  const loadPool = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (poolSearch.trim()) params.set("q", poolSearch.trim());
      const res = await apiFetch<{ precedents: PrecedentItem[] }>(`/api/precedents?${params.toString()}`);
      setPool(res.precedents);
    } catch {
      // yoksay
    }
  }, [poolSearch]);

  useEffect(() => {
    const t = setTimeout(loadPool, 180);
    return () => clearTimeout(t);
  }, [loadPool]);

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1800);
  }

  async function handleResearch(e: React.FormEvent) {
    e.preventDefault();
    if (!caseSummary.trim()) return;
    setResearching(true);
    setMsg("");
    try {
      const res = await apiFetch<{
        portal_queries: PortalQuery[];
        matched_precedents: PrecedentItem[];
        analysis_prompt: string;
      }>("/api/precedents/research", {
        method: "POST",
        body: JSON.stringify({
          case_summary: caseSummary,
          law_branch: lawBranch,
          client_role: clientRole,
          candidate_texts: candidateTexts,
        }),
      });
      setPortalQueries(res.portal_queries);
      setMatchedPrecs(res.matched_precedents);
      setAnalysisPrompt(res.analysis_prompt);
    } catch (err: any) {
      setMsg(err.message || "Araştırma başarısız.");
    } finally {
      setResearching(false);
    }
  }

  async function handleAutoParseNewText(val: string) {
    setNewText(val);
    if (val.trim().length >= 30 && !newEsas && !newKarar) {
      try {
        const res = await apiFetch<{ extracted: Record<string, string> }>("/api/precedents/parse-preview", {
          method: "POST",
          body: JSON.stringify({ full_text: val }),
        });
        const ex = res.extracted;
        if (ex.court_type) setNewCourt(ex.court_type);
        if (ex.chamber) setNewChamber(ex.chamber);
        if (ex.esas_no) setNewEsas(ex.esas_no);
        if (ex.karar_no) setNewKarar(ex.karar_no);
        if (ex.karar_tarihi) setNewTarih(ex.karar_tarihi);
        if (ex.law_branch) setNewBranch(ex.law_branch);
      } catch {
        // yoksay
      }
    }
  }

  async function handleSavePrecedent(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    try {
      const res = await apiFetch<{ precedent: PrecedentItem }>("/api/precedents", {
        method: "POST",
        body: JSON.stringify({
          full_text: newText,
          court_type: newCourt,
          chamber: newChamber,
          esas_no: newEsas,
          karar_no: newKarar,
          karar_tarihi: newTarih,
          law_branch: newBranch,
          client_side: newSide,
          tags: newTags.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      setNewText("");
      setNewChamber("");
      setNewEsas("");
      setNewKarar("");
      setNewTarih("");
      setNewTags("");
      setShowAddForm(false);
      setSelectedPrec(res.precedent);
      setMsg("Doğrulanmış emsal karar havuza kaydedildi ve Atölye taramasına dahil edildi.");
      loadPool();
    } catch (err: any) {
      setMsg(err.message || "Karar kaydedilemedi.");
    }
  }

  async function handleUploadFile(file: File | null) {
    if (!file) return;
    setMsg("");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("client_side", newSide);
    try {
      const res = await apiFetch<{ precedent: PrecedentItem }>("/api/precedents/upload", {
        method: "POST",
        body: fd,
      });
      setSelectedPrec(res.precedent);
      setMsg(`"${file.name}" ayrıştırıldı (E. ${res.precedent.esas_no || "-"}, K. ${res.precedent.karar_no || "-"}) ve havuza eklendi.`);
      loadPool();
    } catch (err: any) {
      setMsg(err.message || "Dosya yüklenemedi.");
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm("Bu emsal kararı silmek istediğinize emin misiniz?")) return;
    try {
      await apiFetch(`/api/precedents/${id}`, { method: "DELETE" });
      if (selectedPrec?.id === id) setSelectedPrec(null);
      loadPool();
    } catch (err: any) {
      alert(err.message);
    }
  }

  function formatCitationHeader(p: PrecedentItem): string {
    return `${p.court_type} ${p.chamber}, E. ${p.esas_no || "-"}, K. ${p.karar_no || "-"}, T. ${p.karar_tarihi || "-"}`.replace(
      /\s+/g,
      " "
    );
  }

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Gavel className="w-5 h-5 text-[#c59b49]" />
              İçtihat Araştırma & Doğrulanmış Emsal Merkezi
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Sıfır halüsinasyon: Yalnızca gerçek Esas/Karar numaralı Yargıtay, UYAP Emsal (BAM), Danıştay ve AYM kararlarıyla çalışın
            </p>
          </div>
          <div className="flex flex-wrap bg-slate-200/70 p-1 rounded-xl gap-1 w-full sm:w-auto">
            <button
              onClick={() => setTab("research")}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === "research" ? "bg-[#0b1628] text-white" : "text-slate-700"
              }`}
            >
              İçtihat Araştırma & Uygunluk Analizi
            </button>
            <button
              onClick={() => setTab("pool")}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === "pool" ? "bg-[#0b1628] text-white" : "text-slate-700"
              }`}
            >
              Ofis Emsal Havuzu ({pool.length})
            </button>
          </div>
        </div>

        {msg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {msg}
          </div>
        )}

        {/* SEKME 1: ARAŞTIRMA & MÜVEKKİL LEHİNE UYGUNLUK */}
        {tab === "research" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form onSubmit={handleResearch} className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="text-sm font-bold text-slate-900">1. Olay Özeti & Müvekkil Konumu</div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Hukuk Dalı</label>
                  <select
                    value={lawBranch}
                    onChange={(e) => setLawBranch(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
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
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Müvekkil Sıfatı</label>
                  <select
                    value={clientRole}
                    onChange={(e) => setClientRole(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option>Davacı / Müvekkil</option>
                    <option>Davalı / Müvekkil</option>
                    <option>Sanık / Şüpheli</option>
                    <option>Müşteki / Katılan</option>
                    <option>İstinaf / Temyiz Eden</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Uyuşmazlık Özeti & Aranan Hukuki İlke
                </label>
                <textarea
                  required
                  rows={5}
                  value={caseSummary}
                  onChange={(e) => setCaseSummary(e.target.value)}
                  placeholder="Ör. Müvekkil sanık haksız saldırıya uğradığı esnada kendisini savunmuştur; TCK m. 25 meşru müdafaa ve m. 27/2 sınırın aşılması nedeniyle beraat yönünde Yargıtay kararları arıyoruz..."
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Yargıtay / UYAP Portalından Bulduğunuz Aday Karar Metinleri (Opsiyonel)
                </label>
                <textarea
                  rows={5}
                  value={candidateTexts}
                  onChange={(e) => setCandidateTexts(e.target.value)}
                  placeholder="Yargıtay veya UYAP Emsal'den bulduğunuz 1 veya birkaç karar metnini buraya yapıştırın; sistem müvekkil lehine uygunluk analizi paketini hazırlasın..."
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs leading-relaxed"
                />
              </div>

              <button
                type="submit"
                disabled={researching}
                className="w-full py-2.5 px-4 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-[#c59b49]" />
                {researching ? "Taranıyor..." : "Portal Sorgularını & Uygunluk Analiz Paketini Üret"}
              </button>
            </form>

            {/* Sağ Sonuçlar */}
            <div className="lg:col-span-7 space-y-4">
              {portalQueries.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
                  <Gavel className="w-10 h-10 text-slate-300 mx-auto" />
                  <div className="text-sm font-bold text-slate-700">Resmi Portal Sorgu & Uygunluk Analizi</div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    Soldan olay özetini girin: sistem hem <strong>Yargıtay / UYAP Emsal / Danıştay / AYM</strong> için en isabetli sorguları hem de ofis emsal havuzunuzdaki gerçek kararları tarayıp <strong>Pro Köprü Müvekkil Lehine Uygunluk Analiz Paketi</strong> üretir.
                  </p>
                </div>
              ) : (
                <>
                  {/* Resmi Portal Sorgu Kartları */}
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                    <div className="text-sm font-bold text-slate-900">2. Resmi Portallarda Tek Tıkla Ara</div>
                    <div className="space-y-2">
                      {portalQueries.map((pq, idx) => (
                        <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-slate-900">{pq.portal}</div>
                            <code className="block text-xs text-[#0b1628] font-semibold mt-0.5 break-all">{pq.query}</code>
                            <div className="text-[11px] text-slate-500 mt-0.5">{pq.tip}</div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => copyText(`pq-${idx}`, pq.query)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-semibold cursor-pointer hover:bg-slate-100"
                            >
                              {copiedKey === `pq-${idx}` ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                              Kopyala
                            </button>
                            <a
                              href={pq.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0b1628] text-white text-xs font-semibold"
                            >
                              Aç <ExternalLink className="w-3 h-3 text-[#c59b49]" />
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Havuzdan Eşleşen Gerçek Kararlar */}
                  {matchedPrecs.length > 0 && (
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2.5">
                      <div className="text-sm font-bold text-slate-900">
                        Ofis Doğrulanmış Emsal Havuzundan Eşleşenler ({matchedPrecs.length})
                      </div>
                      {matchedPrecs.map((p) => (
                        <div key={p.id} className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">{formatCitationHeader(p)}</span>
                            <button
                              onClick={() => copyText(`mp-${p.id}`, `${formatCitationHeader(p)}\n${p.full_text}`)}
                              className="text-[11px] font-semibold text-[#0b1628] hover:underline cursor-pointer"
                            >
                              {copiedKey === `mp-${p.id}` ? "Kopyalandı!" : "Alıntıyı Kopyala"}
                            </button>
                          </div>
                          <p className="text-slate-600 line-clamp-2">{p.snippet}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Pro Köprü Uygunluk Analiz Paketi */}
                  <div className="bg-amber-50/70 rounded-2xl border border-amber-200 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          3. Müvekkil Lehine Uygunluk Analizi (Pro Köprü Paketi)
                        </div>
                        <p className="text-xs text-slate-600">
                          Kopyalayıp Gemini Pro veya Antigravity'ye yapıştırın: her gerçek kararı 0–100 puanlayıp lehe/aleyhe ayırır.
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => copyText("analysis", analysisPrompt)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0b1628] text-white text-xs font-bold cursor-pointer"
                        >
                          {copiedKey === "analysis" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-[#c59b49]" />}
                          {copiedKey === "analysis" ? "Kopyalandı!" : "Analiz Paketini Kopyala"}
                        </button>
                        <a
                          href="https://gemini.google.com/app"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-800"
                        >
                          Gemini Pro <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* SEKME 2: OFİS DOĞRULANMIŞ EMSAL HAVUZU */}
        {tab === "pool" && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={poolSearch}
                  onChange={(e) => setPoolSearch(e.target.value)}
                  placeholder="Esas no, karar no, daire veya karar içeriğinde ara..."
                  className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".udf,.pdf,.docx,.tif,.tiff,.txt,.rtf"
                  onChange={(e) => {
                    handleUploadFile(e.target.files?.[0] || null);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
                <button
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#c59b49]" /> Karar Dosyası Yükle
                </button>
                <button
                  onClick={() => setShowAddForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#c59b49]" /> Metin Yapıştırarak Ekle
                </button>
              </div>
            </div>

            {showAddForm && (
              <form onSubmit={handleSavePrecedent} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
                <div className="text-sm font-bold text-slate-900">
                  Yeni Doğrulanmış Emsal Karar Ekle (Daire, Esas ve Karar No metinden otomatik çıkarılır)
                </div>
                <textarea
                  required
                  rows={7}
                  value={newText}
                  onChange={(e) => handleAutoParseNewText(e.target.value)}
                  placeholder="Yargıtay Karar Arama veya UYAP Emsal'den kopyaladığınız tam karar metnini buraya yapıştırın..."
                  className="w-full p-3.5 rounded-xl border border-slate-300 text-xs font-serif leading-relaxed"
                />
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                  <select
                    value={newCourt}
                    onChange={(e) => setNewCourt(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option>Yargıtay</option>
                    <option>UYAP Emsal / BAM</option>
                    <option>Danıştay</option>
                    <option>Anayasa Mahkemesi</option>
                    <option>İlk Derece</option>
                  </select>
                  <input
                    value={newChamber}
                    onChange={(e) => setNewChamber(e.target.value)}
                    placeholder="Daire (ör. 1. Ceza Dairesi)"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    value={newEsas}
                    onChange={(e) => setNewEsas(e.target.value)}
                    placeholder="Esas No (ör. 2024/1234)"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    value={newKarar}
                    onChange={(e) => setNewKarar(e.target.value)}
                    placeholder="Karar No (ör. 2025/567)"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    value={newTarih}
                    onChange={(e) => setNewTarih(e.target.value)}
                    placeholder="Karar Tarihi (15.03.2025)"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                    placeholder="Hukuk Dalı"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <select
                    value={newSide}
                    onChange={(e) => setNewSide(e.target.value as any)}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="lehe">Müvekkil Lehine</option>
                    <option value="notr">Genel / İlke Kararı</option>
                    <option value="aleyhe">Karşı Görüş (Aleyhe)</option>
                  </select>
                  <input
                    value={newTags}
                    onChange={(e) => setNewTags(e.target.value)}
                    placeholder="Etiketler (virgülle)"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    Vazgeç
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-lg bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
                  >
                    Doğrulanmış Kararı Kaydet
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-5 space-y-2.5">
                {pool.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">
                    Henüz kaydedilmiş emsal karar yok. Yargıtay veya UYAP'tan bulduğunuz gerçek kararları ekleyerek kalıcı ofis içtihat havuzunuzu oluşturun.
                  </div>
                ) : (
                  pool.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => setSelectedPrec(p)}
                      className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer ${
                        selectedPrec?.id === p.id
                          ? "bg-[#0b1628] text-white border-[#0b1628]"
                          : "bg-white border-slate-200 hover:border-slate-300 text-slate-800"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold truncate">
                          {p.court_type} {p.chamber}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            p.client_side === "lehe"
                              ? "bg-emerald-100 text-emerald-800"
                              : p.client_side === "aleyhe"
                              ? "bg-red-100 text-red-700"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {p.client_side === "lehe" ? "Lehe" : p.client_side === "aleyhe" ? "Aleyhe" : "İlke"}
                        </span>
                      </div>
                      <div className={`text-[11px] font-mono mt-1 ${selectedPrec?.id === p.id ? "text-[#e8c67c]" : "text-[#0b1628]"}`}>
                        E. {p.esas_no || "-"} · K. {p.karar_no || "-"} {p.karar_tarihi ? `· T. ${p.karar_tarihi}` : ""}
                      </div>
                      <p className={`text-xs mt-1.5 line-clamp-2 ${selectedPrec?.id === p.id ? "text-slate-300" : "text-slate-500"}`}>
                        {p.snippet}
                      </p>
                    </button>
                  ))
                )}
              </div>

              <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 min-h-[420px] p-5">
                {!selectedPrec ? (
                  <div className="p-14 text-center text-xs text-slate-500">
                    Tam metni görmek ve dilekçe atıf bloğunu kopyalamak için soldan bir emsal karar seçin.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-200">
                      <div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                          <CheckCircle2 className="w-3 h-3" /> DOĞRULANMIŞ GERÇEK KARAR
                        </span>
                        <h3 className="text-base font-bold text-slate-900 mt-1">{formatCitationHeader(selectedPrec)}</h3>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {selectedPrec.law_branch} · Kaynak: {selectedPrec.source_origin}
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            copyText(
                              "sel-cite",
                              `${formatCitationHeader(selectedPrec)}\n\n"${selectedPrec.full_text.slice(0, 1200)}"`
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
                        >
                          {copiedKey === "sel-cite" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-[#c59b49]" />}
                          Atıf Kopyala
                        </button>
                        <button
                          onClick={() => handleDelete(selectedPrec.id)}
                          className="p-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <pre className="whitespace-pre-wrap font-serif text-sm leading-7 text-slate-800 bg-slate-50 p-4 rounded-xl border border-slate-200 max-h-[540px] overflow-y-auto">
                      {selectedPrec.full_text}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
