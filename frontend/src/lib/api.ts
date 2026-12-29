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
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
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

  if (res.status === 401 && retryOn401 && !path.startsWith("/api/auth/")) {
    const refreshed = await fetch("/api/auth/refresh", {
      method: "POST",
      credentials: "include",
    });
    if (refreshed.ok) {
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
  const res = await fetch(resolvedUrl, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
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
