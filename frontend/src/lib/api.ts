// Same-origin by default: the Next.js server proxies /api/* to the private backend
// (see src/app/api/[...path]/route.ts), so the session cookie stays first-party.
export const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

/** Sent on every state-changing request; the backend rejects mutations without it (CSRF defence). */
export const CSRF_HEADERS = { "X-SignalLab-Request": "1" };

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public details?: unknown,
  ) {
    super(message);
  }
  get isUnavailable() {
    return this.status === 0 || this.code === "backend_unavailable";
  }
}

export type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>;

export function buildQuery(q?: Query): string {
  if (!q) return "";
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => p.append(k, String(x)));
    else p.append(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Inside the workspace, an expired or missing session sends the user to sign in and back. */
function redirectToLogin() {
  if (typeof window === "undefined" || !window.location.pathname.startsWith("/app")) return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  // Full reload on purpose: it discards every cached response from the expired session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/login?next=${next}`);
}

export async function api<T>(path: string, init?: RequestInit & { query?: Query }): Promise<T> {
  const { query, ...rest } = init ?? {};
  const method = (rest.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { ...(rest.headers as Record<string, string> | undefined) };
  if (rest.body && !(rest.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (method !== "GET" && method !== "HEAD") Object.assign(headers, CSRF_HEADERS);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}${buildQuery(query)}`, { ...rest, method, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError("SignalLab can't reach its server right now. Check your connection and try again.", 0, "backend_unavailable");
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    if (res.status === 401 && err?.code === "not_authenticated") redirectToLogin();
    throw new ApiError(err?.message ?? `Request failed (${res.status})`, res.status, err?.code ?? "http_error", err?.details);
  }
  return body as T;
}

export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

/** Upload with real byte-level progress (fetch has no upload progress events). */
export function uploadFile<T>(path: string, form: FormData, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/v1${path}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-SignalLab-Request", "1");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new ApiError("SignalLab can't reach its server right now.", 0, "backend_unavailable"));
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as T);
      else {
        const err = (body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
        if (xhr.status === 401) redirectToLogin();
        reject(new ApiError(err?.message ?? `Upload failed (${xhr.status})`, xhr.status, err?.code ?? "http_error", err?.details));
      }
    };
    xhr.send(form);
  });
}
