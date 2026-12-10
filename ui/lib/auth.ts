import { cookies, headers } from "next/headers";

export const sessionCookie = "ory_kratos_session";

export function appOrigin() {
  return new URL(process.env.WR_UI_ORIGIN ?? "http://localhost:3000").origin;
}

// The pages @ory/nextjs sends the browser to when it starts or restarts a flow.
export function oryConfig() {
  return {
    project: {
      login_ui_url: "/login",
      registration_ui_url: "/login",
      settings_ui_url: "/settings",
      recovery_ui_url: "/recovery",
      verification_ui_url: "/verification",
      error_ui_url: "/error",
    },
  };
}

/** The CSP nonce proxy.ts made for this request, for Kratos's webauthn.js. */
export async function scriptNonce() {
  return (await headers()).get("x-nonce") ?? undefined;
}

// Kratos sends the browser to /login?flow=<id>. proxy.ts moves the id into this cookie, scoped
// to the page's path, so the address bar stays /login. Each page reads it back here.
export const flowCookie = "wr_flow";
export const flowPages = new Set(["/login", "/recovery", "/verification", "/settings"]);
export const flowId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page's query, with the flow id from the cookie when the link has none. */
export async function withFlow<T extends Record<string, string | string[] | undefined>>(params: T | Promise<T>) {
  const query = await params;
  if (query.flow) return query;
  const flow = (await cookies()).get(flowCookie)?.value;
  return flow && flowId.test(flow) ? { ...query, flow } : query;
}
