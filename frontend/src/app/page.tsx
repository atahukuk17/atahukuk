"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  FileCheck2,
  FilePlus2,
  FileText,
  Gavel,
  Lock,
  ScanText,
  Search,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, DocumentSummary, formatDateTR } from "@/lib/api";

interface StatsData {
  total_documents: number;
  total_petitions: number;
  total_sources: number;
  total_udf: number;
  total_ocr: number;
  total_tif: number;
  branch_counts: Record<string, number>;
  source_categories: Record<string, number>;
  recent_documents: DocumentSummary[];
}

interface DeadlinePreview {
  id: string;
  title: string;
  case_number: string;
  due_date_tr: string;
  days_remaining: number;
  urgency: string;
}

export default function DashboardPage() {
  const router = useRouter();
  const [stats, setStats] = useState<StatsData | null>(null);
  const [upcomingDeadlines, setUpcomingDeadlines] = useState<DeadlinePreview[]>([]);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"both" | "title" | "content">("both");
  const [targetLib, setTargetLib] = useState<"petition" | "source">("petition");

  useEffect(() => {
    apiFetch<StatsData>("/api/documents/stats")
      .then(setStats)
      .catch(() => {});
    apiFetch<{ deadlines: DeadlinePreview[] }>("/api/deadlines?status=aktif")
      .then((res) => setUpcomingDeadlines((res.deadlines || []).slice(0, 5)))
      .catch(() => {});
  }, []);

  function handleQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    const dest = targetLib === "petition" ? "/dilekceler" : "/kaynaklar";
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    params.set("mode", mode);
    router.push(`${dest}?${params.toString()}`);
  }

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6">
        {/* Üst Arama Hero Kartı */}
        <div className="rounded-2xl bg-gradient-to-br from-[#0b1628] via-[#122442] to-[#0b1628] text-white p-4 sm:p-7 shadow-lg border border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3 sm:mb-4">
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-bold tracking-tight">AtaHukuk Kurumsal Hafıza & Belge Kasası</h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-1">
                AES-256 şifreli dilekçe arşivi, `.udf` okuma/çıkarma, `.tif` Türkçe OCR ve mevzuat/doktrin kütüphanesi
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold px-3 py-1 rounded-full bg-[#c59b49]/20 text-[#e8c67c] border border-[#c59b49]/40">
              <Lock className="w-3.5 h-3.5" /> Şifreli Kasa Aktif
            </span>
          </div>

          <form onSubmit={handleQuickSearch} className="space-y-3 mt-5">
            <div className="flex flex-col md:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Dilekçe, kanun maddesi, esas no veya hukuki kavram arayın..."
                  className="w-full pl-11 pr-4 py-3 rounded-xl bg-white text-slate-900 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-[#c59b49]"
                />
              </div>
              <button
                type="submit"
                className="px-6 py-3 rounded-xl bg-[#c59b49] hover:bg-[#b58c3c] text-[#0b1628] font-bold text-sm transition-colors cursor-pointer shrink-0"
              >
                Arşivde Ara
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-1 bg-slate-900/60 p-1 rounded-lg border border-slate-700 w-full sm:w-auto">
                {[
                  { id: "both", label: "Başlık + İçerik" },
                  { id: "title", label: "Yalnızca Başlık" },
                  { id: "content", label: "Yalnızca İçerik" },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id as any)}
                    className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                      mode === m.id ? "bg-[#c59b49] text-[#0b1628]" : "text-slate-300 hover:text-white"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1 bg-slate-900/60 p-1 rounded-lg border border-slate-700">
                <button
                  type="button"
                  onClick={() => setTargetLib("petition")}
                  className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                    targetLib === "petition" ? "bg-white text-[#0b1628]" : "text-slate-300"
                  }`}
                >
                  Dilekçe Arşivi
                </button>
                <button
                  type="button"
                  onClick={() => setTargetLib("source")}
                  className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                    targetLib === "source" ? "bg-white text-[#0b1628]" : "text-slate-300"
                  }`}
                >
                  Kaynak Kütüphanesi
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* İstatistik Kartları */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
              <span>DİLEKÇE ARŞİVİ</span>
              <FileText className="w-4 h-4 text-[#c59b49]" />
            </div>
            <div className="text-3xl font-bold text-slate-900 mt-2">{stats?.total_petitions ?? 0}</div>
            <div className="text-xs text-slate-500 mt-1">Şifreli ve indekslenmiş dilekçe</div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
              <span>KAYNAK KÜTÜPHANESİ</span>
              <BookOpen className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-3xl font-bold text-slate-900 mt-2">{stats?.total_sources ?? 0}</div>
            <div className="text-xs text-slate-500 mt-1">Kanun, doktrin kitabı & makale</div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
              <span>UYAP .UDF BELGELERİ</span>
              <FileCheck2 className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-3xl font-bold text-slate-900 mt-2">{stats?.total_udf ?? 0}</div>
            <div className="text-xs text-slate-500 mt-1">Okuma & dışa aktarma hazır</div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
              <span>.TIF / OCR İŞLENEN</span>
              <ScanText className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-3xl font-bold text-slate-900 mt-2">{stats?.total_ocr ?? 0}</div>
            <div className="text-xs text-slate-500 mt-1">Türkçe Tesseract OCR ile çözüldü</div>
          </div>
        </div>

        {/* Hızlı İşlemler + Son Yüklenenler */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-800">Hızlı İşlemler</h2>
            <Link
              href="/atolye"
              className="flex items-center justify-between p-4 rounded-xl bg-gradient-to-r from-[#0b1628] to-[#162a4a] text-white border border-[#c59b49]/40 hover:border-[#c59b49] transition-colors group shadow-sm"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-[#c59b49]/20 text-[#e8c67c] flex items-center justify-center">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white">Dilekçe Atölyesi & Pro Köprü</div>
                  <div className="text-xs text-slate-300">Arşiv + Kaynakları Topla, Gemini Pro / Antigravity ile Yaz, .UDF İndir</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#c59b49]" />
            </Link>

            <Link
              href="/ictihat"
              className="flex items-center justify-between p-4 rounded-xl bg-white border border-slate-200 hover:border-[#0b1628] transition-colors group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center">
                  <Gavel className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">İçtihat Merkezi</div>
                  <div className="text-xs text-slate-500">Yargıtay/UYAP sorgu & doğrulanmış emsaller</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0b1628]" />
            </Link>

            <Link
              href="/sureler"
              className="flex items-center justify-between p-4 rounded-xl bg-white border border-slate-200 hover:border-[#0b1628] transition-colors group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-rose-50 text-rose-700 flex items-center justify-center">
                  <CalendarClock className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">Kesin Süre Hesaplayıcı</div>
                  <div className="text-xs text-slate-500">HMK / CMK / İYUK + Adli Tatil takibi</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0b1628]" />
            </Link>

            <Link
              href="/yukle"
              className="flex items-center justify-between p-4 rounded-xl bg-white border border-slate-200 hover:border-[#0b1628] transition-colors group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">Toplu Belge Yükle & OCR</div>
                  <div className="text-xs text-slate-500">.udf, çok sayfalı .tif, .pdf, .docx</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0b1628]" />
            </Link>

            <Link
              href="/yeni-dilekce"
              className="flex items-center justify-between p-4 rounded-xl bg-white border border-slate-200 hover:border-[#0b1628] transition-colors group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-800 flex items-center justify-center">
                  <FilePlus2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">Yeni Dilekçe Yaz & .UDF Çıkar</div>
                  <div className="text-xs text-slate-500">UYAP Editör uyumlu anlık .udf çıktısı</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0b1628]" />
            </Link>

            <Link
              href="/kaynaklar"
              className="flex items-center justify-between p-4 rounded-xl bg-white border border-slate-200 hover:border-[#0b1628] transition-colors group"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">Mevzuat & Doktrin Kütüphanesi</div>
                  <div className="text-xs text-slate-500">TCK, CMK, kitaplar ve makaleler</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0b1628]" />
            </Link>
          </div>

          <div className="lg:col-span-8 space-y-5">
            {upcomingDeadlines.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                    <CalendarClock className="w-4 h-4 text-rose-600" /> Yaklaşan Kesin Süreler
                  </h2>
                  <Link href="/sureler" className="text-xs font-semibold text-[#0b1628] hover:underline">
                    Tüm Süreler →
                  </Link>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100">
                  {upcomingDeadlines.map((dl) => (
                    <Link
                      key={dl.id}
                      href="/sureler"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{dl.title}</div>
                        {dl.case_number && <div className="text-slate-500 text-[11px]">{dl.case_number}</div>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-semibold text-slate-700">{dl.due_date_tr}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                            dl.urgency === "gecikti" || dl.urgency === "kritik"
                              ? "bg-red-100 text-red-700"
                              : dl.urgency === "yaklasan"
                              ? "bg-amber-100 text-amber-900"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {dl.days_remaining < 0
                            ? `${Math.abs(dl.days_remaining)} gün geçti`
                            : dl.days_remaining === 0
                            ? "BUGÜN SON!"
                            : `${dl.days_remaining} gün`}
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-800">Son Eklenen Belgeler</h2>
              <Link href="/dilekceler" className="text-xs font-semibold text-[#0b1628] hover:underline">
                Tümünü Gör →
              </Link>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100">
              {!stats || stats.recent_documents.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Henüz belge yüklenmedi. İlk `.udf`, `.tif`, `.pdf` veya `.docx` dilekçenizi yükleyerek arşivi başlatın.
                </div>
              ) : (
                stats.recent_documents.map((doc) => (
                  <Link
                    key={doc.id}
                    href={`${doc.library_type === "source" ? "/kaynaklar" : "/dilekceler"}?doc=${doc.id}`}
                    className="flex items-center justify-between gap-4 p-4 hover:bg-slate-50 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {doc.file_ext.replace(".", "")}
                        </span>
                        <span className="text-sm font-semibold text-slate-900 truncate">{doc.title}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        {doc.library_type === "source" ? "Kaynak Kütüphanesi" : "Dilekçe Arşivi"} · {doc.law_branch} ·{" "}
                        {doc.uploader_name}
                      </div>
                    </div>
                    <span className="text-xs text-slate-400 shrink-0">{formatDateTR(doc.created_at)}</span>
                  </Link>
                ))
              )}
            </div>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
