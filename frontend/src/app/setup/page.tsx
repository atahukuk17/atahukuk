"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Scale, ShieldCheck } from "lucide-react";
import { apiFetch, setAuthTokens } from "@/lib/api";
import { useAuth } from "@/components/AuthProvider";

export default function SetupPage() {
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { refreshUser } = useAuth();
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Parola en az 8 karakter olmalıdır.");
      return;
    }
    if (password !== passwordConfirm) {
      setError("Parolalar eşleşmiyor.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<any>(
        "/api/auth/setup",
        {
          method: "POST",
          body: JSON.stringify({
            username,
            full_name: fullName,
            email,
            password,
          }),
        },
        false
      );
      if (res?.access_token) setAuthTokens(res.access_token, res.refresh_token);
      await refreshUser();
      router.replace("/");
    } catch (err: any) {
      setError(err.message || "Kurulum başarısız.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0b1628] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="bg-[#13233d] px-7 py-6 text-white border-b border-[#c59b49]/30">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-[#0b1628] border border-[#c59b49]/50 flex items-center justify-center text-[#c59b49]">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold">AtaHukuk İlk Kurulum</h1>
              <p className="text-xs text-slate-300">Yönetici (Ortak) Hesabı Oluşturma</p>
            </div>
          </div>
          <p className="text-xs text-slate-300/90 mt-3 leading-relaxed">
            Bu ekran yalnızca ilk kurulumda görünür. Yönetici hesabınız oluşturulduktan sonra ekibinizdeki diğer avukat ve stajyerleri yalnızca güvenli davetiye bağlantısıyla ekleyebilirsiniz.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-7 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Ad Soyad</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Av. Ahmet Yılmaz"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kullanıcı Adı</label>
              <input
                type="text"
                required
                minLength={3}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ahmet.yilmaz"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">E-Posta</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="avukat@atahukuk.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Güçlü Parola (En az 8 karakter)</label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Parola Tekrar</label>
            <input
              type="password"
              required
              minLength={8}
              value={passwordConfirm}
              onChange={(e) => setPasswordConfirm(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#0b1628]"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-[#c59b49]" />
            {submitting ? "Kasa Oluşturuluyor..." : "Yönetici Hesabını Oluştur"}
          </button>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 pt-1">
            <Lock className="w-3 h-3" />
            <span>AES-256-GCM Dosya Kasası & Argon2id Parola Koruması</span>
          </div>
        </form>
      </div>
    </div>
  );
}
