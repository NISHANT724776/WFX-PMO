/**
 * API client. Sign-in lives in httpOnly cookies, so this code never sees or stores a token.
 * Every call sends the cookies, adds the CSRF header on writes, and when the 15-minute access token has run out it renews it once
 * (shared between parallel calls) and repeats the request. If the session is really over, listeners are told why.
 */
// "" = same origin: Next.js forwards /api/* to the backend (see next.config.ts), so the cookies are first-party everywhere.
export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "";
const CSRF_COOKIE = "wfx_csrf";

export type Page<T> = { items: T[]; total: number; page: number; size: number };
export type Row = Record<string, unknown> & { id: string };

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public detail?: unknown) {
    super(message);
  }
}

/** Reasons the server gives (X-Auth-Code) when a session is over. */
export type SignOutReason = "idle" | "session_expired" | "revoked" | "inactive" | "reuse" | "invalid" | "missing" | "expired";
export type AuthEvent = { type: "signed_out"; reason: SignOutReason } | { type: "gate"; code: "password_change_required" | "mfa_enrollment_required" };
const listeners = new Set<(e: AuthEvent) => void>();
export function onAuthEvent(fn: (e: AuthEvent) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const emit = (e: AuthEvent) => listeners.forEach((f) => f(e));

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.split("; ").find((c) => c.startsWith(CSRF_COOKIE + "="));
  return m ? decodeURIComponent(m.split("=")[1]) : "";
}

const SAFE = ["GET", "HEAD", "OPTIONS"];
let renewing: Promise<boolean> | null = null;

/** Ask for a new access token. Parallel callers share one request. "retry" means another tab just did it, so the cookies are already fresh. */
function renew(): Promise<boolean> {
  renewing ??= (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, { method: "POST", credentials: "include", headers: { "X-CSRF-Token": csrfToken() } });
      if (res.ok) return true;
      if (res.headers.get("X-Auth-Code") === "retry") { await new Promise((r) => setTimeout(r, 400)); return true; }
      return false;
    } catch {
      return false;
    } finally {
      setTimeout(() => { renewing = null; }, 0);
    }
  })();
  return renewing;
}

export type RawInit = Omit<RequestInit, "credentials"> & { background?: boolean };

/** fetch for the API: path is relative to /api/v1. Returns the Response (use api() for JSON). */
export async function rawFetch(path: string, init: RawInit = {}): Promise<Response> {
  const { background, ...rest } = init;
  const method = (rest.method ?? "GET").toUpperCase();
  const send = () => {
    const headers = new Headers(rest.headers);
    if (!SAFE.includes(method)) { const t = csrfToken(); if (t) headers.set("X-CSRF-Token", t); }
    if (background) headers.set("X-Background", "1"); // polling must not keep an idle session alive
    return fetch(`${API_BASE}/api/v1${path}`, { ...rest, method, headers, credentials: "include" });
  };
  let res: Response;
  try {
    res = await send();
  } catch {
    throw new ApiError(0, "Cannot reach the server. Is the API running?");
  }
  const authCall = path.startsWith("/auth/login") || path.startsWith("/auth/mfa/verify") || path.startsWith("/auth/refresh") || path.startsWith("/auth/logout") || path.startsWith("/auth/forgot") || path.startsWith("/auth/reset");
  if (res.status === 401 && !authCall) {
    const code = res.headers.get("X-Auth-Code");
    // "missing": the access cookie is gone (older remembered sign-ins let it lapse after 15 minutes) but the refresh cookie may still be good
    if ((code === "expired" || code === "retry" || code === "missing") && (await renew())) {
      try { res = await send(); } catch { throw new ApiError(0, "Cannot reach the server. Is the API running?"); }
    }
    if (res.status === 401) emit({ type: "signed_out", reason: (res.headers.get("X-Auth-Code") ?? "invalid") as SignOutReason });
  } else if (res.status === 403) {
    const code = res.headers.get("X-Auth-Code");
    if (code === "password_change_required" || code === "mfa_enrollment_required") emit({ type: "gate", code });
  }
  return res;
}

function messageFrom(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown })?.detail;
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string") return (detail as { message: string }).message;
  if (Array.isArray(detail))
    return detail.map((d) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`).join("; ");
  return fallback;
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown; background?: boolean } = {}): Promise<T> {
  const res = await rawFetch(path, {
    method: opts.method ?? "GET",
    headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    background: opts.background,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, messageFrom(data, `Request failed (${res.status})`), res.headers.get("X-Auth-Code") ?? undefined, (data as { detail?: unknown } | null)?.detail);
  return data as T;
}

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** Save a blob the browser just received as a file. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Authenticated file download (a plain link cannot be used for a protected file). */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await rawFetch(path);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, typeof body?.detail === "string" ? body.detail : `Download failed (${res.status})`);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  saveBlob(await res.blob(), name);
}

/** POST one file with plain text fields as multipart form data (task attachments). */
export async function apiUpload<T>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  Object.entries(fields).forEach(([k, v]) => form.append(k, v));
  form.append("file", file);
  const res = await rawFetch(path, { method: "POST", body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, messageFrom(data, `Upload failed (${res.status})`));
  return data as T;
}

/** POST a file plus a JSON config as multipart form data (used by Excel imports of master data). */
export async function apiForm<T>(path: string, file: File, config: unknown): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  form.append("config", JSON.stringify(config ?? {}));
  const res = await rawFetch(path, { method: "POST", body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, messageFrom(data, `Request failed (${res.status})`));
  return data as T;
}
