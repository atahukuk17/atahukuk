"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  Server,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { apiFetch, formatDateTR } from "@/lib/api";

interface AdminUser {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: "admin" | "lawyer" | "intern";
  role_label: string;
  totp_enabled: boolean;
  is_active: boolean;
  active_sessions: number;
  created_at: string;
}

interface InviteRow {
  id: string;
  email: string;
  full_name: string;
  role: string;
  role_label: string;
  invite_code?: string;
  max_uses?: number;
  used_count?: number;
  expires_at: string;
  accepted_at: string | null;
}

interface AuditRow {
  id: string;
  username: string;
  action: string;
  target_type: string;
  target_id: string;
  ip_address: string;
  details: Record<string, any>;
  created_at: string;
}

export default function YonetimPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<"team" | "audit" | "system">("team");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [sysStatus, setSysStatus] = useState<any>(null);

  const [invEmail, setInvEmail] = useState("");
  const [invName, setInvName] = useState("");
  const [invRole, setInvRole] = useState<"admin" | "lawyer" | "intern">("lawyer");
  const [invMaxUses, setInvMaxUses] = useState<number>(5);
  const [generatedCode, setGeneratedCode] = useState("");
  const [generatedLink, setGeneratedLink] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const [uRes, iRes, aRes, sRes] = await Promise.all([
        apiFetch<{ users: AdminUser[] }>("/api/admin/users"),
        apiFetch<{ invitations: InviteRow[] }>("/api/admin/invitations"),
        apiFetch<{ logs: AuditRow[] }>("/api/admin/audit-logs?limit=100"),
        apiFetch<any>("/api/admin/system-status"),
      ]);
      setUsers(uRes.users);
      setInvites(iRes.invitations);
      setLogs(aRes.logs);
      setSysStatus(sRes);
    } catch (e: any) {
      setErr(e.message || "Yönetim verileri yüklenemedi.");
    }
  }, []);

  useEffect(() => {
    if (user?.role === "admin") loadAll();
  }, [user, loadAll]);

  if (user && user.role !== "admin") {
    return (
      <AppShell>
        <div className="p-10 text-center text-sm text-red-600 font-semibold">
          Bu ekran yalnızca Yönetici (Ortak) yetkisine sahip personel tarafından görüntülenebilir.
        </div>
      </AppShell>
    );
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    setGeneratedCode("");
    setGeneratedLink("");
    try {
      const res = await apiFetch<{ invitation: { invite_path: string; invite_code: string } }>("/api/admin/invitations", {
        method: "POST",
        body: JSON.stringify({
          email: invEmail.trim(),
          full_name: invName.trim(),
          role: invRole,
          max_uses: invMaxUses,
          expires_hours: 168,
        }),
      });
      const fullUrl = `${window.location.origin}${res.invitation.invite_path}`;
      setGeneratedCode(res.invitation.invite_code);
      setGeneratedLink(fullUrl);
      setInvEmail("");
      setInvName("");
      setMsg("Güvenli ofis davet kodu oluşturuldu. Ekip üyeleri bu kodla giriş ekranından kullanıcı adı oluşturabilir.");
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function updateUserRole(uid: string, role: string) {
    try {
      await apiFetch(`/api/admin/users/${uid}`, { method: "PATCH", body: JSON.stringify({ role }) });
      loadAll();
    } catch (e: any) {
      alert(e.message);
    }
  }

  async function toggleUserActive(u: AdminUser) {
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: !u.is_active }),
      });
      loadAll();
    } catch (e: any) {
      alert(e.message);
    }
  }

  async function revokeSessions(uid: string) {
    try {
      const res = await apiFetch<{ revoked_count: number }>(`/api/admin/users/${uid}/revoke-sessions`, {
        method: "POST",
      });
      setMsg(`${res.revoked_count} aktif oturum anında sonlandırıldı.`);
      loadAll();
    } catch (e: any) {
      alert(e.message);
    }
  }

  async function deleteInvite(id: string) {
    try {
      await apiFetch(`/api/admin/invitations/${id}`, { method: "DELETE" });
      loadAll();
    } catch (e: any) {
      alert(e.message);
    }
  }

  return (
    <AppShell>
      <div className="p-3 sm:p-6 max-w-6xl mx-auto space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#c59b49] shrink-0" />
              Yönetim & Güvenlik Merkezi
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Kapalı devre ekip erişimi (Yönetici, Avukat, Stajyer), davetiye yönetimi ve değiştirilemez denetim izi
            </p>
          </div>
          <div className="flex flex-wrap bg-slate-200/70 p-1 rounded-xl gap-1 w-full sm:w-auto">
            {[
              { id: "team", label: "Ekip & Davetiyeler", icon: Users },
              { id: "audit", label: "Denetim İzi (Audit Log)", icon: Activity },
              { id: "system", label: "Şifreleme & Sistem", icon: Server },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id as any)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    tab === t.id ? "bg-[#0b1628] text-white" : "text-slate-700"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {msg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> <span>{msg}</span>
          </div>
        )}
        {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{err}</div>}

        {tab === "team" && (
          <div className="space-y-5">
            <form onSubmit={handleCreateInvite} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div>
                <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#c59b49]" /> Davet Kodu & Ekip Üyesi Ekleme
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  E-posta veya ad girmeden genel ofis davet kodu üretebilir ya da belirli bir personel için kod oluşturabilirsiniz.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <input
                  type="text"
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  placeholder="Ad Soyad (Opsiyonel)"
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
                <input
                  type="email"
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                  placeholder="E-posta (Opsiyonel)"
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
                <select
                  value={invRole}
                  onChange={(e) => setInvRole(e.target.value as any)}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="lawyer">Avukat</option>
                  <option value="intern">Stajyer</option>
                  <option value="admin">Yönetici (Ortak)</option>
                </select>
                <select
                  value={invMaxUses}
                  onChange={(e) => setInvMaxUses(Number(e.target.value))}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value={1}>1 Kişilik Kod</option>
                  <option value={5}>5 Kişilik Ofis Kodu</option>
                  <option value={10}>10 Kişilik Ofis Kodu</option>
                </select>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-semibold cursor-pointer"
                >
                  Davet Kodu Üret
                </button>
              </div>

              {generatedCode && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-amber-900">
                        Paylaşılabilir Davet Kodu (7 gün geçerli — Giriş ekranındaki &quot;Davet Koduyla Kayıt Ol&quot; sekmesine yazılır):
                      </div>
                      <div className="mt-1 text-lg font-mono font-extrabold tracking-widest text-[#0b1628]">
                        {generatedCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(generatedCode)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0b1628] text-white font-semibold cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#c59b49]" /> Kodu Kopyala
                    </button>
                  </div>
                  {generatedLink && (
                    <div className="pt-2 border-t border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
                      <code className="text-[11px] text-slate-700 break-all">{generatedLink}</code>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(generatedLink)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400 bg-white text-slate-800 font-semibold cursor-pointer"
                      >
                        <Copy className="w-3 h-3" /> Linki Kopyala
                      </button>
                    </div>
                  )}
                </div>
              )}
            </form>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
                Yetkili Ofis Ekibi ({users.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="px-5 py-3">Personel</th>
                      <th className="px-4 py-3">Rol</th>
                      <th className="px-4 py-3">2FA</th>
                      <th className="px-4 py-3">Oturum</th>
                      <th className="px-4 py-3">Durum</th>
                      <th className="px-5 py-3 text-right">İşlemler</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-5 py-3">
                          <div className="font-semibold text-slate-900">{u.full_name}</div>
                          <div className="text-slate-500">
                            @{u.username} · {u.email}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            value={u.role}
                            disabled={u.id === user?.id}
                            onChange={(e) => updateUserRole(u.id, e.target.value)}
                            className="px-2.5 py-1 rounded border border-slate-300 bg-white text-xs"
                          >
                            <option value="admin">Yönetici (Ortak)</option>
                            <option value="lawyer">Avukat</option>
                            <option value="intern">Stajyer</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full font-semibold ${
                              u.totp_enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {u.totp_enabled ? "Aktif" : "Kapalı"}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-medium">{u.active_sessions} aktif</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full font-semibold ${
                              u.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-100 text-red-700"
                            }`}
                          >
                            {u.is_active ? "Aktif" : "Pasif"}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right space-x-2">
                          <button
                            onClick={() => revokeSessions(u.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-50 cursor-pointer"
                          >
                            <LogOut className="w-3 h-3" /> Oturumu Kes
                          </button>
                          {u.id !== user?.id && (
                            <button
                              onClick={() => toggleUserActive(u)}
                              className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                                u.is_active
                                  ? "bg-red-50 text-red-700 hover:bg-red-100"
                                  : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                              }`}
                            >
                              {u.is_active ? "Pasife Al" : "Aktifleştir"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {invites.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
                  Davetiyeler ({invites.length})
                </div>
                <div className="divide-y divide-slate-100 text-xs">
                  {invites.map((inv) => (
                    <div key={inv.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {inv.invite_code && (
                          <button
                            type="button"
                            onClick={() => navigator.clipboard.writeText(inv.invite_code || "")}
                            title="Kodu kopyala"
                            className="font-mono font-bold px-2 py-0.5 rounded bg-amber-100 text-[#0b1628] hover:bg-amber-200 cursor-pointer"
                          >
                            {inv.invite_code}
                          </button>
                        )}
                        <span className="font-semibold text-slate-900">
                          {inv.full_name || inv.email || "Genel Ofis Davet Kodu"}
                        </span>
                        {inv.email && <span className="text-slate-500">({inv.email})</span>} ·{" "}
                        <span className="font-medium text-[#0b1628]">{inv.role_label}</span> ·{" "}
                        <span className="text-slate-600">
                          Kullanım: {inv.used_count ?? (inv.accepted_at ? 1 : 0)}/{inv.max_uses ?? 1}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-slate-500">
                          {inv.accepted_at ? `Tamamlandı (${formatDateTR(inv.accepted_at)})` : `Son: ${formatDateTR(inv.expires_at)}`}
                        </span>
                        {!inv.accepted_at && (
                          <button onClick={() => deleteInvite(inv.id)} className="text-red-600 cursor-pointer">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "audit" && (
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
              Son 100 Denetim Kaydı (Audit Log)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Tarih</th>
                    <th className="px-4 py-2.5">Kullanıcı</th>
                    <th className="px-4 py-2.5">İşlem</th>
                    <th className="px-4 py-2.5">Hedef</th>
                    <th className="px-4 py-2.5">IP</th>
                    <th className="px-4 py-2.5">Detay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{formatDateTR(l.created_at)}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-800">@{l.username}</td>
                      <td className="px-4 py-2.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 font-mono font-semibold text-[11px]">
                          {l.action}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{l.target_type || "-"}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{l.ip_address || "-"}</td>
                      <td className="px-4 py-2.5 text-slate-500 max-w-xs truncate">
                        {Object.keys(l.details || {}).length ? JSON.stringify(l.details) : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "system" && sysStatus && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-semibold mb-1">Dosya Kasası Şifrelemesi</div>
              <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-[#c59b49]" /> {sysStatus.encryption}
              </div>
              <div className="text-slate-500 mt-1">
                Şifreli kasa: {sysStatus.vault_file_count} dosya ({sysStatus.vault_size_mb} MB)
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-semibold mb-1">Parola & Oturum Güvenliği</div>
              <div className="text-sm font-bold text-slate-900">{sysStatus.password_hashing}</div>
              <div className="text-slate-500 mt-1">HttpOnly Oturum + TOTP 2FA + Davetiye Koruması</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-semibold mb-1">Türkçe OCR Motoru (.tif / .pdf)</div>
              <div className="text-sm font-bold text-emerald-700">
                {sysStatus.tesseract_available ? "Tesseract OCR Hazır (Türkçe)" : "Tesseract Bulunamadı"}
              </div>
              <div className="text-slate-500 mt-1 font-mono">{sysStatus.tesseract_path}</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-slate-500 font-semibold mb-1">Desteklenen Belge Formatları</div>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {sysStatus.supported_extensions.map((ext: string) => (
                  <span key={ext} className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono">
                    {ext}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
