import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { cookies, redirect } = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn((location: string) => { throw new Error(location); }),
}));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("next/navigation", () => ({ redirect }));

import { api } from "./api";

beforeEach(() => {
  vi.restoreAllMocks();
  cookies.mockResolvedValue({
    get: (key: string) => ({ name: key, value: key === "ory_kratos_session" ? "session-token=" : "private-cookie" }),
  });
});

test("forwards only the Kratos cookie", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
  await expect(api<{ ok: boolean }>("/api/me")).resolves.toEqual({ ok: true });
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get("cookie")).toBe("ory_kratos_session=session-token=");
});

test("an unauthorized API answer redirects to the login page", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 401 }));
  await expect(api("/api/me")).rejects.toThrow("/login");
});

test("a valid session requiring a second factor enters the Kratos step-up flow", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "Additional authentication required", code: "aal2_required" }, { status: 403 }));
  await expect(api("/api/me")).rejects.toThrow("/login?aal=aal2");
});
