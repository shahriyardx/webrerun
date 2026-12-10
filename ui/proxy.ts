import { isIP } from "node:net";
import { RateLimiterMemory } from "rate-limiter-flexible";
import { createOryMiddleware } from "@ory/nextjs/middleware";
import { NextRequest, NextResponse } from "next/server";
import { appOrigin, flowCookie, flowId, flowPages, sessionCookie } from "./lib/auth";

const loginLimit = new RateLimiterMemory({ points: 12, duration: 60 });
// Without a trusted client IP, flows are limited one by one. The ceiling only stops guessing spread over
// many fresh flows; one client at 1 request per second cannot reach it.
const allFlowsLimit = new RateLimiterMemory({ points: 600, duration: 60 });

const publicPages = new Set(["/", "/login", "/setup", "/recovery", "/verification", "/error", "/service-unavailable"]);
const oryPath = /^\/(?:self-service\/(?:login|logout|settings|recovery|verification|errors)(?:\/|$)|sessions\/whoami$|\.well-known\/ory\/)/;

function securedResponse(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const development = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'nonce-" + nonce + "'" + (development ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    "connect-src 'self'" + (development ? " ws: wss:" : ""),
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("x-ory-proxy", "1");
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (oryPath.test(path)) {
    return NextResponse.redirect(new URL("/.ory" + path + request.nextUrl.search, appOrigin()), 307);
  }
  if (path.startsWith("/.ory/")) {
    return proxyOry(request);
  }
  if (!publicPages.has(path) && !request.cookies.has(sessionCookie)) {
    if (path.startsWith("/replay/")) return new NextResponse(null, { status: 401 });
    return NextResponse.redirect(new URL("/login", appOrigin()));
  }
  const flow = request.nextUrl.searchParams.get("flow");
  if (flow !== null && flowPages.has(path) && request.method === "GET") {
    const clean = new URL(path, appOrigin());
    request.nextUrl.searchParams.forEach((value, key) => { if (key !== "flow") clean.searchParams.append(key, value); });
    const response = NextResponse.redirect(clean, 303);
    response.headers.set("Cache-Control", "private, no-store");
    if (flowId.test(flow)) {
      response.cookies.set(flowCookie, flow, {
        path, httpOnly: true, sameSite: "lax", maxAge: 60 * 60, secure: clean.protocol === "https:",
      });
    }
    return response;
  }
  return securedResponse(request);
}

async function proxyOry(request: NextRequest) {
  const path = request.nextUrl.pathname.slice("/.ory".length);
  if (!oryPath.test(path)) return new NextResponse(null, { status: 404 });

  const lastForwarded = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "";
  const client = process.env.WR_TRUST_PROXY === "true" && isIP(lastForwarded) ? lastForwarded : "";
  if (path === "/self-service/login" && request.method === "POST") {
    try {
      await loginLimit.consume(client || "flow:" + (request.nextUrl.searchParams.get("flow") ?? ""));
      if (!client) await allFlowsLimit.consume("all");
    } catch {
      return NextResponse.json({ error: { message: "Too many sign-in attempts. Try again in a minute." } }, {
        status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" },
      });
    }
  }

  let body: Blob | undefined;
  if (request.body) {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const reader = request.body.getReader();
    let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 128 * 1024) {
        await reader.cancel();
        return new NextResponse(null, { status: 413 });
      }
      chunks.push(new Uint8Array(chunk.value));
    }
    body = new Blob(chunks);
  }

  const origin = appOrigin();
  const target = new URL(path + request.nextUrl.search, origin);
  const headers = new Headers(request.headers);
  headers.set("host", target.host);
  headers.set("x-forwarded-proto", target.protocol.slice(0, -1));
  const ory = createOryMiddleware({ trustedOrigins: [origin] });
  try {
    const response = await ory(new NextRequest(target, { headers, method: request.method, body }));
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  } catch {
    return NextResponse.redirect(new URL("/service-unavailable", origin), 303);
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
