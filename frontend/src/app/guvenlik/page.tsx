"use client";

import React, { useState } from "react";
import { CheckCircle2, KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch } from "@/lib/api";

export default function GuvenlikPage() {
  const { user, refreshUser } = useAuth();
  const [setupData, setSetupData] = useState<{ secret: string; qr_svg: string } | null>(null);
  const [code, setCode] = useState("");
  const [disablePass, setDisablePass] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function start2FA() {
    setErr("");
    setMsg("");
    try {
      const data = await apiFetch<{ secret: string; qr_svg: string }>("/api/auth/2fa/setup", { method: "POST" });
      setSetupData(data);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function enable2FA(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      await apiFetch("/api/auth/2fa/enable", { method: "POST", body: JSON.stringify({ code }) });
      setSetupData(null);
      setCode("");
      setMsg("İki Aşamalı Doğrulama (2FA) hesabınızda başarıyla etkinleştirildi.");
      await refreshUser();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function disable2FA(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      await apiFetch("/api/auth/2fa/disable", { method: "POST", body: JSON.stringify({ password: disablePass }) });
      setDisablePass("");
      setMsg("2FA devre dışı bırakıldı.");
      await refreshUser();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-3xl mx-auto space-y-4 sm:space-y-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#c59b49]" />
            Hesap Güvenliği & İki Aşamalı Doğrulama (2FA)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Müvekkil verilerini korumak için Google Authenticator veya Microsoft Authenticator ile 2FA etkinleştirmeniz önerilir.
          </p>
        </div>

        {msg && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" /> {msg}
          </div>
        )}
        {err && <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{err}</div>}

        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-bold text-slate-900">İki Aşamalı Doğrulama Durumu</div>
              <div className="text-xs text-slate-500 mt-0.5">
                {user?.totp_enabled
                  ? "Hesabınız 6 haneli Authenticator doğrulamasıyla korunuyor."
                  : "Şu an yalnızca kullanıcı adı ve parola ile giriş yapıyorsunuz."}
              </div>
            </div>
            <span
              className={`text-xs font-bold px-3 py-1 rounded-full ${
                user?.totp_enabled ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
              }`}
            >
              {user?.totp_enabled ? "AKTİF" : "PASİF"}
            </span>
          </div>

          {!user?.totp_enabled && !setupData && (
            <button
              onClick={start2FA}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0b1628] text-white text-xs font-semibold cursor-pointer hover:bg-[#13233d]"
            >
              <KeyRound className="w-4 h-4 text-[#c59b49]" />
              2FA Kurulumunu Başlat
            </button>
          )}

          {setupData && (
            <form onSubmit={enable2FA} className="space-y-4 pt-4 border-t border-slate-100">
              <p className="text-xs text-slate-600">
                1. Telefonunuzdaki Authenticator uygulamasıyla aşağıdaki QR kodu tarayın (veya anahtarı elle girin):
              </p>
              <div className="flex flex-col sm:flex-row items-center gap-5 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <img src={setupData.qr_svg} alt="2FA QR Kodu" className="w-40 h-40 bg-white p-2 rounded-lg border" />
                <div className="space-y-2 text-xs">
                  <div className="text-slate-500">Manuel Kurulum Anahtarı:</div>
                  <code className="block px-3 py-2 rounded-lg bg-white border font-mono text-slate-900 select-all">
                    {setupData.secret}
                  </code>
                </div>
              </div>
              <div className="flex items-end gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    2. Uygulamada görünen 6 haneli kodu girin
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="123456"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 font-mono text-sm tracking-widest"
                  />
                </div>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-lg bg-[#0b1628] text-white text-xs font-semibold cursor-pointer"
                >
                  Doğrula ve Etkinleştir
                </button>
              </div>
            </form>
          )}

          {user?.totp_enabled && (
            <form onSubmit={disable2FA} className="pt-4 border-t border-slate-100 flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[220px]">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  2FA'yı kapatmak için mevcut parolanızı girin
                </label>
                <input
                  type="password"
                  required
                  value={disablePass}
                  onChange={(e) => setDisablePass(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
              >
                <ShieldOff className="w-3.5 h-3.5" /> 2FA'yı Kapat
              </button>
            </form>
          )}
        </div>
      </div>
    </AppShell>
  );
}
