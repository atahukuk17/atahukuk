export interface User {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: "admin" | "lawyer" | "intern";
  role_label: string;
  totp_enabled: boolean;
  is_active: boolean;
  created_at?: string;
}

export interface DocumentSummary {
  id: string;
  library_type: "petition" | "source";
  title: string;
  original_filename: string;
  file_ext: string;
  file_size: number;
  law_branch: string;
  doc_subtype: string;
  court_name: string;
  case_number: string;
  source_author: string;
  source_category: string;
  page_count: number;
  ocr_used: boolean;
  is_confidential: boolean;
  summary: string;
  snippet: string;
  tags: string[];
  created_by: string;
  uploader_name: string;
  created_at: string;
  updated_at: string;
  is_duplicate?: boolean;
}

export interface DocumentChunk {
  id: string;
  chunk_index: number;
  page_number: number | null;
  article_ref: string;
  heading: string;
  content: string;
}

export interface DocumentDetail extends DocumentSummary {
  full_text: string;
  chunks: DocumentChunk[];
  allowed_user_ids: string[];
}

const TOKEN_KEY = "ata_access_token";
const REFRESH_TOKEN_KEY = "ata_refresh_token";

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAccessToken(token: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // yoksay
  }
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setRefreshToken(token: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.localStorage.setItem(REFRESH_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(REFRESH_TOKEN_KEY);
    }
  } catch {
    // yoksay
  }
}

export function setAuthTokens(accessToken?: string | null, refreshToken?: string | null) {
  if (accessToken !== undefined) setAccessToken(accessToken);
  if (refreshToken !== undefined) setRefreshToken(refreshToken);
}

export function clearAuthTokens() {
  setAccessToken(null);
  setRefreshToken(null);
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const savedToken = getAccessToken();
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(savedToken ? { Authorization: `Bearer ${savedToken}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  // Bulut ortamında NEXT_PUBLIC_API_URL veya yerelde büyük/streaming istekler için doğrudan backend adresi
  const publicApiBase = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
  let targetUrl = path;
  if (publicApiBase && path.startsWith("/api/")) {
    targetUrl = `${publicApiBase}${path}`;
  } else if (isFormData && typeof window !== "undefined" && path.startsWith("/api/")) {
    const host = window.location.hostname || "127.0.0.1";
    if (window.location.port === "3000") {
      targetUrl = `http://${host}:8000${path}`;
    }
  }

  const res = await fetch(targetUrl, {
    ...options,
    headers,
    credentials: "include",
  });

  if (res.status === 401 && retryOn401 && (!path.startsWith("/api/auth/") || path === "/api/auth/me")) {
    const refreshUrl = publicApiBase ? `${publicApiBase}/api/auth/refresh` : "/api/auth/refresh";
    const savedRefresh = getRefreshToken();
    const refreshed = await fetch(refreshUrl, {
      method: "POST",
      credentials: "include",
      headers: savedRefresh ? { "Content-Type": "application/json" } : undefined,
      body: savedRefresh ? JSON.stringify({ refresh_token: savedRefresh }) : undefined,
    });
    if (refreshed.ok) {
      try {
        const refData = await refreshed.json();
        if (refData?.access_token) setAccessToken(refData.access_token);
        if (refData?.refresh_token) setRefreshToken(refData.refresh_token);
      } catch {
        // yoksay
      }
      return apiFetch<T>(path, options, false);
    }
  }

  if (!res.ok) {
    let msg = `İstek başarısız (${res.status})`;
    try {
      const errData = await res.json();
      if (errData?.detail) msg = typeof errData.detail === "string" ? errData.detail : JSON.stringify(errData.detail);
    } catch {
      // yoksay
    }
    throw new ApiError(msg, res.status);
  }

  return (await res.json()) as T;
}

export async function downloadFile(url: string, fallbackName: string, method: "GET" | "POST" = "GET", body?: any) {
  const publicApiBase = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
  const resolvedUrl = publicApiBase && url.startsWith("/api/") ? `${publicApiBase}${url}` : url;
  const savedToken = getAccessToken();
  const dlHeaders: Record<string, string> = {
    ...(body ? { "Content-Type": "application/json" } : {}),
    ...(savedToken ? { Authorization: `Bearer ${savedToken}` } : {}),
  };
  const res = await fetch(resolvedUrl, {
    method,
    credentials: "include",
    headers: Object.keys(dlHeaders).length ? dlHeaders : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new Error("Dosya indirilemedi.");
  }
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  let filename = fallbackName;
  const utfMatch = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch) {
    filename = decodeURIComponent(utfMatch[1]);
  } else {
    const plainMatch = cd.match(/filename="([^"]+)"/i);
    if (plainMatch) filename = plainMatch[1];
  }

  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTR(iso?: string | null): string {
  if (!iso) return "-";
  try {
    return new Date(iso).toLocaleString("tr-TR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
