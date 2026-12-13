export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

// Pages where a 401 is an answer to show (a wrong password), not a lost session.
const signInPages = new Set(["/login", "/setup"]);
// A 401 from these is a form error ("current password is wrong", "sign in again to add a passkey"), not a lost session.
const formErrors = new Set(["/api/me/password", "/auth/passkey/register/begin", "/auth/passkey/register/finish"]);

/** Calls the WebRerun API on this origin with the session cookie. JSON in and out; a 204 gives undefined. */
export async function api<T = void>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("accept", "application/json");
  if (typeof init?.body === "string" && !headers.has("content-type")) headers.set("content-type", "application/json");

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "same-origin", cache: "no-store" });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(503, "The recording API is unavailable.");
  }
  if (res.status === 401 && !signInPages.has(location.pathname) && !formErrors.has(path.split("?")[0])) {
    location.assign(loginPath());
  }
  if (!res.ok) {
    const body: { error?: unknown } = await res.json().catch(() => ({}));
    throw new ApiError(res.status, typeof body?.error === "string" ? body.error : "The operation could not be completed.");
  }
  return res.status === 204 ? (undefined as T) : res.json() as Promise<T>;
}

/** The sign-in page, set to come back here afterwards. */
export function loginPath(): string {
  const here = location.pathname + (location.search ?? "");
  return here === "/" ? "/login" : "/login?next=" + encodeURIComponent(here);
}

/** A same-site path to go to after sign-in, or the default. */
export function nextPath(raw: string | null, fallback = "/sessions"): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : fallback;
}

/** The message of an API error; anything else is rethrown. */
export function apiMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  throw error;
}
