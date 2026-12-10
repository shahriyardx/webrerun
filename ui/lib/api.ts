import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { sessionCookie } from "./auth";
import type { CurrentUser } from "./models";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiResponse(path: string, init?: RequestInit): Promise<Response> {
  const origin = new URL(process.env.WR_API_URL ?? "http://webrerun:8081");
  const url = new URL(path, origin);
  if (url.origin !== origin.origin || !url.pathname.startsWith("/api/")) {
    throw new Error("Invalid WebRerun API path");
  }

  const cookie = (await cookies()).get(sessionCookie);
  const headers = new Headers(init?.headers);
  headers.delete("cookie");
  headers.set("accept", "application/json");
  // Kratos signs the original cookie bytes, including Base64 padding.
  if (cookie?.value && /^[A-Za-z0-9_+=.~-]+$/.test(cookie.value)) {
    headers.set("cookie", sessionCookie + "=" + cookie.value);
  }
  if (init?.body) headers.set("content-type", "application/json");

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers,
      redirect: "error",
      cache: "no-store",
      signal: init?.signal ?? AbortSignal.timeout(60_000),
    });
  } catch {
    throw new ApiError(503, "The recording API is unavailable.");
  }
  return res;
}

export async function api<T = void>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiResponse(path, init);
  if (res.status === 401) redirect("/login");
  if (res.status === 502) redirect("/service-unavailable");
  if (!res.ok) {
    let message = "The operation could not be completed.";
    const body: { error?: unknown; code?: unknown } = await res.json().catch(() => ({}));
    if (res.status === 403 && body?.code === "aal2_required") redirect("/login?aal=aal2");
    if (typeof body?.error === "string") message = body.error;
    throw new ApiError(res.status, message);
  }
  return res.status === 204 ? (undefined as T) : res.json() as Promise<T>;
}

export const currentUser = cache(() => api<CurrentUser>("/api/me"));
