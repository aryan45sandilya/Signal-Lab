/**
 * Same-origin proxy to the SignalLab API.
 *
 * The browser only ever talks to this Next.js server; requests under /api/* are forwarded to the
 * backend on the private network (API_INTERNAL_URL, read at runtime). This keeps the session
 * cookie first-party and lets the backend stay unreachable from the internet.
 */
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const RAW_BACKEND = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8010";
// Render's `hostport` reference has no scheme ("signallab-api:8000"); private-network traffic is plain HTTP.
const BACKEND = (RAW_BACKEND.includes("://") ? RAW_BACKEND : `http://${RAW_BACKEND}`).replace(/\/$/, "");
// Hop-by-hop and host headers must not be forwarded.
const DROP_REQUEST = ["host", "connection", "content-length", "transfer-encoding", "keep-alive", "upgrade", "expect"];
const DROP_RESPONSE = ["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"];

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const target = `${BACKEND}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;

  const headers = new Headers(req.headers);
  DROP_REQUEST.forEach((h) => headers.delete(h));
  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "";
  if (clientIp) headers.set("x-forwarded-for", clientIp);

  const hasBody = !["GET", "HEAD"].includes(req.method);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: "manual",
      cache: "no-store",
    });
  } catch {
    return Response.json(
      { error: { code: "backend_unavailable", message: "SignalLab can't reach its server right now. Try again in a moment.", details: null } },
      { status: 502 },
    );
  }

  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!DROP_RESPONSE.includes(key.toLowerCase()) && key.toLowerCase() !== "set-cookie") out.append(key, value);
  });
  for (const cookie of upstream.headers.getSetCookie()) out.append("set-cookie", cookie);
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE };
