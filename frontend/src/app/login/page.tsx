"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Lock, Scale, ShieldAlert } from "lucide-react";
import { apiFetch, setAccessToken } from "@/lib/api";
import { useAuth } from "@/components/AuthProvider";

export default function LoginPage() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [tempToken, setTempToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { refreshUser } = useAuth();
  const router = useRouter();

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await apiFetch<any>(
        "/api/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ identifier, password }),
        },
        false
      );
      if (res.requires_2fa) {
        setTempToken(res.temp_token);
      } else {
        if (res.access_token) setAccessToken(res.access_token);
        await refreshUser();
        router.replace("/");
      }
    } catch (err: any) {
      setError(err.message || "Giriş başarısız.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify2FA(e: React.FormEvent) {
    e.preventDefault();
    if (!tempToken) return;
    setError("");
    setSubmitting(true);
    try {
      const res = await apiFetch<any>(
        "/api/auth/verify-2fa",
        {
          method: "POST",
          body: JSON.stringify({ temp_token: tempToken, code: totpCode }),
        },
        false
      );
      if (res?.access_token) setAccessToken(res.access_token);
      await refreshUser();
      router.replace("/");
    } catch (err: any) {
      setError(err.message || "2FA kodu doğrulanamadı.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0b1628] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="bg-[#13233d] px-7 py-6 text-white border-b border-[#c59b49]/30">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#0b1628] border border-[#c59b49]/50 flex items-center justify-center text-[#c59b49]">
              <Scale className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">AtaHukuk</h1>
              <p className="text-xs text-[#e2be74]">Yetkili Personel Girişi</p>
            </div>
          </div>
        </div>

        {!tempToken ? (
          <form onSubmit={handleLogin} className="p-7 space-y-4">
            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Kullanıcı Adı veya E-Posta</label>
              <input
                type="text"
                required
                autoFocus
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="kullanici.adi"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Parola</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Lock className="w-4 h-4 text-[#c59b49]" />
              {submitting ? "Doğrulanıyor..." : "Güvenli Giriş Yap"}
            </button>

            <div className="pt-2 border-t border-slate-100 text-center text-[11px] text-slate-500">
              Kapalı devre sistem: Yalnızca ofis yöneticisinin davet ettiği yetkili personel erişebilir.
            </div>
          </form>
        ) : (
          <form onSubmit={handleVerify2FA} className="p-7 space-y-4">
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              İki Aşamalı Doğrulama (2FA) aktif. Lütfen Authenticator uygulamanızdaki 6 haneli kodu girin.
            </div>
            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">6 Haneli Doğrulama Kodu</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                autoFocus
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
                className="w-full px-3.5 py-3 text-center tracking-[0.4em] text-lg font-mono rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4 text-[#c59b49]" />
              {submitting ? "Kontrol Ediliyor..." : "Kodu Doğrula"}
            </button>
            <button
              type="button"
              onClick={() => {
                setTempToken(null);
                setTotpCode("");
                setError("");
              }}
              className="w-full text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Giriş ekranına dön
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
