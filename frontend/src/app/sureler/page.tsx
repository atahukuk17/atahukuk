"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Plus,
  RotateCcw,
  ScanSearch,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/lib/api";

interface Preset {
  key: string;
  law_type: string;
  label: string;
  unit: "days" | "weeks" | "months";
  amount: number;
  adli_tatil_uzatir: boolean;
}

interface CalcResult {
  notification_date: string;
  due_date: string;
  due_date_tr: string;
  adli_tatil_applied: boolean;
  holiday_shifted: boolean;
  days_remaining: number;
  explanation: string;
}

interface DeadlineRow {
  id: string;
  title: string;
  case_number: string;
  court_name: string;
  law_type: string;
  rule_label: string;
  notification_date_tr: string;
  due_date_tr: string;
  days_remaining: number;
  urgency: "gecikti" | "kritik" | "yaklasan" | "normal" | "tamamlandi";
  adli_tatil_applied: boolean;
  holiday_shifted: boolean;
  explanation: string;
  status: "aktif" | "tamamlandi";
  notes: string;
  created_by_name: string;
}

export default function SurelerPage() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineRow[]>([]);

  const [selectedPreset, setSelectedPreset] = useState("hmk_istinaf");
  const [notifDate, setNotifDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState(2);
  const [unit, setUnit] = useState<"days" | "weeks" | "months">("weeks");
  const [lawType, setLawType] = useState("HMK");
  const [adliTatil, setAdliTatil] = useState(true);
  const [ruleLabel, setRuleLabel] = useState("HMK — İstinaf Başvuru Süresi (2 Hafta)");

  const [preview, setPreview] = useState<CalcResult | null>(null);

  // Kaydetme formu
  const [title, setTitle] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [courtName, setCourtName] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  // Tensip/Karar metninden süre yakalama
  const [scanText, setScanText] = useState("");
  const [detected, setDetected] = useState<{ amount: number; unit: "days" | "weeks" | "months"; matched: string; snippet: string }[]>([]);

  const loadData = useCallback(async () => {
    try {
      const [pRes, dRes] = await Promise.all([
        apiFetch<{ presets: Preset[] }>("/api/deadlines/presets"),
        apiFetch<{ deadlines: DeadlineRow[] }>("/api/deadlines"),
      ]);
      setPresets(pRes.presets);
      setDeadlines(dRes.deadlines);
    } catch {
      // yoksay
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!notifDate || amount < 1) return;
    apiFetch<CalcResult>("/api/deadlines/calculate", {
      method: "POST",
      body: JSON.stringify({
        notification_date: notifDate,
        amount,
        unit,
        law_type: lawType,
        adli_tatil_uzatir: adliTatil,
      }),
    })
      .then(setPreview)
      .catch(() => {});
  }, [notifDate, amount, unit, lawType, adliTatil]);

  function applyPreset(key: string) {
    setSelectedPreset(key);
    const found = presets.find((p) => p.key === key);
    if (found) {
      setAmount(found.amount);
      setUnit(found.unit);
      setLawType(found.law_type);
      setAdliTatil(found.adli_tatil_uzatir);
      setRuleLabel(found.label);
    }
  }

  async function handleSaveDeadline(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await apiFetch("/api/deadlines", {
        method: "POST",
        body: JSON.stringify({
          title,
          case_number: caseNumber,
          court_name: courtName,
          law_type: lawType,
          rule_label: ruleLabel,
          notification_date: notifDate,
          amount,
          unit,
          adli_tatil_uzatir: adliTatil,
          notes,
        }),
      });
      setTitle("");
      setCaseNumber("");
      setCourtName("");
      setNotes("");
      loadData();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDetectText() {
    if (!scanText.trim()) return;
    try {
      const res = await apiFetch<{ matches: any[] }>("/api/deadlines/detect-text", {
        method: "POST",
        body: JSON.stringify({ text: scanText }),
      });
      setDetected(res.matches);
    } catch {
      // yoksay
    }
  }

  async function toggleStatus(d: DeadlineRow) {
    const next = d.status === "aktif" ? "tamamlandi" : "aktif";
    await apiFetch(`/api/deadlines/${d.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: next }),
    });
    loadData();
  }

  async function deleteDeadline(id: string) {
    await apiFetch(`/api/deadlines/${id}`, { method: "DELETE" });
    loadData();
  }

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-[#c59b49]" />
            Tebligat & Kesin Süre Hesaplayıcı (HMK / CMK / İYUK / İİK)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Adli tatil (20 Temmuz – 31 Ağustos), hafta sonu ve Türkiye resmi/dini bayram tatillerini otomatik hesaba katan kesin son gün takibi
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Sol: Hesaplayıcı + Kayıt + Metinden Süre Yakalama */}
          <div className="lg:col-span-5 space-y-4">
            <form onSubmit={handleSaveDeadline} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="text-sm font-bold text-slate-900">Kesin Süre Hesapla & Takvime Ekle</div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Hazır Usul Şablonu</label>
                <select
                  value={selectedPreset}
                  onChange={(e) => applyPreset(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white font-medium"
                >
                  {presets.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom">Özel Süre Belirle</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Tebliğ / Tefhim Tarihi</label>
                  <input
                    type="date"
                    required
                    value={notifDate}
                    onChange={(e) => setNotifDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Kanun Türü</label>
                  <select
                    value={lawType}
                    onChange={(e) => setLawType(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option>HMK</option>
                    <option>CMK</option>
                    <option>İYUK</option>
                    <option>İİK</option>
                    <option>İş</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Süre Miktarı</label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={amount}
                    onChange={(e) => {
                      setAmount(Number(e.target.value) || 1);
                      setSelectedPreset("custom");
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Birim</label>
                  <select
                    value={unit}
                    onChange={(e) => {
                      setUnit(e.target.value as any);
                      setSelectedPreset("custom");
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="days">Gün</option>
                    <option value="weeks">Hafta</option>
                    <option value="months">Ay</option>
                  </select>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input type="checkbox" checked={adliTatil} onChange={(e) => setAdliTatil(e.target.checked)} />
                <span>Adli Tatil uzatması uygula (20 Temmuz – 31 Ağustos arası → HMK/İYUK 7 Eylül, CMK 3 Eylül)</span>
              </label>

              {/* Anlık Hesaplama Sonuç Kutusu */}
              {preview && (
                <div className="p-4 rounded-xl bg-[#0b1628] text-white space-y-1.5">
                  <div className="text-[11px] text-[#e8c67c] font-semibold">HESAPLANAN KESİN SON GÜN</div>
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="text-2xl font-bold tracking-tight">{preview.due_date_tr}</div>
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-white/15">
                      {preview.days_remaining < 0
                        ? `${Math.abs(preview.days_remaining)} gün geçmiş`
                        : preview.days_remaining === 0
                        ? "BUGÜN SON GÜN!"
                        : `${preview.days_remaining} gün kaldı`}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed pt-1">{preview.explanation}</p>
                </div>
              )}

              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Takip Başlığı (ör. Ahmet Yılmaz İstinaf Son Günü)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={courtName}
                    onChange={(e) => setCourtName(e.target.value)}
                    placeholder="Mahkeme"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    value={caseNumber}
                    onChange={(e) => setCaseNumber(e.target.value)}
                    placeholder="Esas No (2026/123 E.)"
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Kısa not (opsiyonel)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 rounded-xl bg-[#c59b49] hover:bg-[#b58c3c] text-[#0b1628] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> {saving ? "Kaydediliyor..." : "Ofis Süre Takvimine Ekle"}
                </button>
              </div>
            </form>

            {/* Tensip / Karar Metninden Otomatik Süre Yakalama */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <ScanSearch className="w-4 h-4 text-[#c59b49]" /> Tensip Zaptı / Gerekçeli Karardan Süre Yakala
              </div>
              <textarea
                rows={3}
                value={scanText}
                onChange={(e) => setScanText(e.target.value)}
                placeholder="Karar veya tensip zaptı metnini yapıştırın (ör. '...tebliğden itibaren 2 hafta kesin süre içinde...')"
                className="w-full p-2.5 rounded-xl border border-slate-300 text-xs"
              />
              <button
                type="button"
                onClick={handleDetectText}
                className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 cursor-pointer"
              >
                Metindeki Süreleri Tespit Et
              </button>
              {detected.length > 0 && (
                <div className="space-y-1.5">
                  {detected.map((d, idx) => (
                    <div key={idx} className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-amber-950">{d.matched}</div>
                        <div className="text-slate-600 truncate">{d.snippet}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAmount(d.amount);
                          setUnit(d.unit);
                          setRuleLabel(`Metinden tespit: ${d.matched}`);
                          setSelectedPreset("custom");
                        }}
                        className="shrink-0 px-2.5 py-1 rounded bg-[#0b1628] text-white font-semibold cursor-pointer"
                      >
                        Uygula
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Sağ: Kayıtlı Ofis Süreleri */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="text-sm font-bold text-slate-900">Ofis Süre Takip Listesi ({deadlines.length})</div>
              <span className="text-[11px] text-slate-500">En acil tarih en üstte sıralanır</span>
            </div>

            {deadlines.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-500">
                Henüz kayıtlı kesin süre yok. Soldaki hesaplayıcıdan ilk dosya sürenizi ekleyin; yaklaşan süreler Ana Panel'de de otomatik görünür.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {deadlines.map((d) => (
                  <div key={d.id} className={`p-4 flex flex-wrap items-start justify-between gap-3 ${d.status === "tamamlandi" ? "opacity-60 bg-slate-50/60" : ""}`}>
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            d.urgency === "tamamlandi"
                              ? "bg-emerald-100 text-emerald-800"
                              : d.urgency === "gecikti" || d.urgency === "kritik"
                              ? "bg-red-100 text-red-700"
                              : d.urgency === "yaklasan"
                              ? "bg-amber-100 text-amber-900"
                              : "bg-blue-50 text-blue-800"
                          }`}
                        >
                          {d.urgency === "tamamlandi"
                            ? "TAMAMLANDI"
                            : d.days_remaining < 0
                            ? `${Math.abs(d.days_remaining)} GÜN GEÇTİ`
                            : d.days_remaining === 0
                            ? "BUGÜN SON GÜN!"
                            : `${d.days_remaining} GÜN KALDI`}
                        </span>
                        <span className="text-xs font-mono font-bold text-[#0b1628]">{d.due_date_tr}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                          {d.law_type}
                        </span>
                        {d.adli_tatil_applied && (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-amber-50 text-amber-900 font-semibold">
                            Adli Tatil Uzatmalı
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold text-slate-900">{d.title}</div>
                      <div className="text-xs text-slate-500">
                        {d.court_name ? `${d.court_name} · ` : ""}
                        {d.case_number ? `${d.case_number} · ` : ""}
                        Tebliğ: {d.notification_date_tr} · {d.rule_label}
                      </div>
                      {d.notes && <div className="text-xs text-slate-600 italic">Not: {d.notes}</div>}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => toggleStatus(d)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
                      >
                        {d.status === "aktif" ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Tamamla
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" /> Geri Al
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => deleteDeadline(d.id)}
                        className="p-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
