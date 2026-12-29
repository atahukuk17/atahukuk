"use client";

import React from "react";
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
  Scale,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Users,
} from "lucide-react";
import { useAuth } from "./AuthProvider";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f7f8fa] p-6">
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

  return (
    <div className="min-h-screen flex bg-[#f7f8fa]">
      {/* Sol Kurumsal Kenar Çubuğu */}
      <aside className="w-64 shrink-0 bg-[#0b1628] text-slate-200 flex flex-col border-r border-slate-800/80">
        <div className="px-5 py-5 border-b border-slate-800/80 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#13233d] border border-[#c59b49]/40 flex items-center justify-center text-[#c59b49] shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold text-white tracking-tight text-base leading-tight">AtaHukuk</div>
            <div className="text-[11px] text-[#c59b49]/90 font-medium">Şifreli Hukuk Kasası</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? "bg-[#162a4a] text-white border border-[#c59b49]/35 shadow-sm"
                    : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? "text-[#c59b49]" : "text-slate-400"}`} />
                <span>{item.label}</span>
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
      </aside>

      {/* Ana İçerik Alanı */}
      <main className="flex-1 min-w-0 overflow-y-auto">{children}</main>
    </div>
  );
}
