"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Scale, UserPlus } from "lucide-react";
import { apiFetch, setAuthTokens } from "@/lib/api";
import { useAuth } from "@/components/AuthProvider";

function InviteAcceptInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const router = useRouter();
  const { refreshUser } = useAuth();

  const [inviteInfo, setInviteInfo] = useState<{ email: string; full_name: string; role_label: string } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoadError("Davetiye kodu eksik.");
      return;
    }
    apiFetch<{ email: string; full_name: string; role_label: string }>(`/api/auth/invite/${token}`, {}, false)
      .then((data) => {
        setInviteInfo(data);
        setFullName(data.full_name || "");
        setEmail(data.email || "");
      })
      .catch((err) => setLoadError(err.message || "Davetiye geçersiz veya süresi dolmuş."));
  }, [token]);

  async function handleAccept(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await apiFetch<any>(
        `/api/auth/invite/${token}/accept`,
        {
          method: "POST",
          body: JSON.stringify({ username, full_name: fullName, email, password }),
        },
        false
      );
      if (res?.access_token) setAuthTokens(res.access_token, res.refresh_token);
      await refreshUser();
      router.replace("/");
    } catch (err: any) {
      setError(err.message || "Hesap oluşturulamadı.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0b1628] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="bg-[#13233d] px-7 py-6 text-white border-b border-[#c59b49]/30 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0b1628] border border-[#c59b49]/50 flex items-center justify-center text-[#c59b49]">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">AtaHukuk Ekip Davetiyesi</h1>
            <p className="text-xs text-slate-300">Kişisel hesap bilgilerinizi belirleyin</p>
          </div>
        </div>

        <div className="p-7">
          {loadError ? (
            <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{loadError}</div>
          ) : !inviteInfo ? (
            <p className="text-sm text-slate-500 text-center py-6">Davetiye doğrulanıyor...</p>
          ) : (
            <form onSubmit={handleAccept} className="space-y-4">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                {inviteInfo.email && (
                  <div>
                    <span className="text-slate-500">E-Posta:</span>{" "}
                    <span className="font-semibold text-slate-800">{inviteInfo.email}</span>
                  </div>
                )}
                <div>
                  <span className="text-slate-500">Atanan Rol:</span>{" "}
                  <span className="font-semibold text-[#0b1628]">{inviteInfo.role_label}</span>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Ad Soyad</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kullanıcı Adı</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="ad.soyad"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Parola (En az 8 karakter)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <UserPlus className="w-4 h-4 text-[#c59b49]" />
                {submitting ? "Hesap Oluşturuluyor..." : "Davetiyeyi Kabul Et ve Giriş Yap"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function InvitePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0b1628]" />}>
      <InviteAcceptInner />
    </Suspense>
  );
}
