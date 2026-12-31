"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  BrainCircuit,
  CalendarClock,
  FilePlus2,
  FileText,
  Gavel,
  LayoutDashboard,
  LogOut,
  Menu,
  Scale,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "./AuthProvider";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sayfa değişince mobil menüyü otomatik kapat
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Mobil menü açıkken arka plan kaydırmasını kilitle
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileMenuOpen]);

  if (loading || !user) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-[#f7f8fa] p-6">
        <div className="flex flex-col items-center gap-3 text-center max-w-sm">
          <div className="w-10 h-10 rounded-xl bg-[#0b1628] text-[#c59b49] flex items-center justify-center animate-pulse">
            <Scale className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-700">AtaHukuk güvenli oturum kontrol ediliyor...</p>
          <p className="text-xs text-slate-500">
            Bulut sunucusu uyku modundaysa uyanması 20–40 saniye sürebilir.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-1 px-4 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Sayfayı Yenile
          </button>
        </div>
      </div>
    );
  }

  const navItems = [
    { href: "/", label: "Ana Panel", icon: LayoutDashboard },
    { href: "/legal-agent", label: "Akıl Yürüten Asistan", icon: BrainCircuit },
    { href: "/atolye", label: "Atölye & Pro Köprü", icon: Sparkles },
    { href: "/ictihat", label: "İçtihat Merkezi", icon: Gavel },
    { href: "/sureler", label: "Süre Hesaplayıcı", icon: CalendarClock },
    { href: "/dilekceler", label: "Dilekçe Arşivi", icon: FileText },
    { href: "/kaynaklar", label: "Kaynak Kütüphanesi", icon: BookOpen },
    { href: "/yukle", label: "Belge Yükle & OCR", icon: UploadCloud },
    { href: "/yeni-dilekce", label: "Hızlı .UDF Editörü", icon: FilePlus2 },
    { href: "/guvenlik", label: "Güvenlik & 2FA", icon: ShieldCheck },
  ];

  if (user.role === "admin") {
    navItems.push({ href: "/yonetim", label: "Yönetim Merkezi", icon: Users });
  }

  const activeNav = navItems.find((item) =>
    item.href === "/" ? pathname === "/" : pathname.startsWith(item.href)
  );

  const mobileBottomItems = [
    { href: "/", label: "Panel", icon: LayoutDashboard },
    { href: "/dilekceler", label: "Dilekçeler", icon: FileText },
    { href: "/kaynaklar", label: "Kaynaklar", icon: BookOpen },
    { href: "/yukle", label: "Yükle", icon: UploadCloud },
  ];

  const renderSidebarContent = (isMobile = false) => (
    <>
      <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#13233d] border border-[#c59b49]/40 flex items-center justify-center text-[#c59b49] shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-white tracking-tight text-base leading-tight truncate">AtaHukuk</div>
            <div className="text-[11px] text-[#c59b49]/90 font-medium truncate">Şifreli Hukuk Kasası</div>
          </div>
        </div>
        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Menüyü kapat"
            className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileMenuOpen(false)}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                active
                  ? "bg-[#162a4a] text-white border border-[#c59b49]/35 shadow-sm"
                  : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? "text-[#c59b49]" : "text-slate-400"}`} />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800/80 bg-[#08101e]">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="min-w-0">
            <div className="text-sm font-medium text-white truncate">{user.full_name}</div>
            <div className="text-xs text-slate-400 truncate">@{user.username}</div>
          </div>
          <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#c59b49]/20 text-[#e2be74] border border-[#c59b49]/30">
            {user.role_label}
          </span>
        </div>
        <button
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 bg-slate-800/70 hover:bg-red-950/70 hover:text-red-200 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Güvenli Çıkış
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-[100dvh] flex flex-col lg:flex-row bg-[#f7f8fa] max-w-full overflow-x-hidden">
      {/* Mobil / Tablet Üst Başlık Çubuğu (iOS çentik / Android uyumlu) */}
      <header
        className="lg:hidden sticky top-0 z-30 bg-[#0b1628] text-white border-b border-slate-800/80 px-3.5 py-2.5 flex items-center justify-between gap-2"
        style={{ paddingTop: "max(0.625rem, env(safe-area-inset-top))" }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Menüyü aç"
            className="p-2 -ml-1 rounded-lg bg-[#13233d] border border-slate-700/80 text-white active:scale-95 cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5 text-[#c59b49]" />
          </button>
          <Link href="/" className="flex items-center gap-2 min-w-0">
            <Scale className="w-4 h-4 text-[#c59b49] shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold leading-tight truncate">AtaHukuk</div>
              <div className="text-[11px] text-slate-300 leading-tight truncate">
                {activeNav?.label || "Şifreli Hukuk Kasası"}
              </div>
            </div>
          </Link>
        </div>

        <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#c59b49]/20 text-[#e2be74] border border-[#c59b49]/30">
          {user.role_label}
        </span>
      </header>

      {/* Mobil Çekmece Menü (Drawer) */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside
            className="relative z-10 w-[82vw] max-w-[300px] h-full bg-[#0b1628] text-slate-200 flex flex-col shadow-2xl border-r border-slate-800"
            style={{
              paddingTop: "env(safe-area-inset-top)",
              paddingBottom: "env(safe-area-inset-bottom)",
            }}
          >
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Masaüstü Sol Kurumsal Kenar Çubuğu */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-[#0b1628] text-slate-200 flex-col border-r border-slate-800/80 sticky top-0 h-screen">
        {renderSidebarContent(false)}
      </aside>

      {/* Ana İçerik Alanı */}
      <main className="flex-1 min-w-0 w-full pb-20 lg:pb-0 overflow-x-hidden">{children}</main>

      {/* Mobil Alt Hızlı Gezinme Çubuğu (iOS / Android Native Hissi) */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 px-1 pt-1.5"
        style={{ paddingBottom: "max(0.45rem, env(safe-area-inset-bottom))" }}
      >
        {mobileBottomItems.map((item) => {
          const Icon = item.icon;
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg text-[10px] font-semibold ${
                active ? "text-[#0b1628]" : "text-slate-500"
              }`}
            >
              <Icon className={`w-5 h-5 ${active ? "text-[#c59b49]" : "text-slate-400"}`} />
              <span className="truncate max-w-full">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg text-[10px] font-semibold text-slate-500 cursor-pointer"
        >
          <Menu className="w-5 h-5 text-slate-400" />
          <span>Menü</span>
        </button>
      </nav>
    </div>
  );
}
