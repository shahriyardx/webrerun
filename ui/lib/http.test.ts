// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";

import { api, ApiError, nextPath } from "./http";

const assign = vi.fn();
function at(pathname: string) {
  vi.stubGlobal("location", { pathname, assign });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  assign.mockClear();
});

test("sends JSON to the same origin and reads JSON back", async () => {
  at("/sessions");
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
  await expect(api<{ ok: boolean }>("/api/settings", { method: "PUT", body: JSON.stringify({ a: 1 }) })).resolves.toEqual({ ok: true });
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("/api/settings");
  expect(init?.credentials).toBe("same-origin");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
});

test("204 answers resolve to undefined", async () => {
  at("/sessions");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  await expect(api("/auth/logout", { method: "POST" })).resolves.toBeUndefined();
});

test("an API error carries the status and the server's message", async () => {
  at("/admin");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "the last owner cannot be removed" }, { status: 400 }));
  const error = await api("/api/admins/x", { method: "DELETE" }).catch((e) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 400, message: "the last owner cannot be removed" });
});

test("a 401 sends the browser to the login page", async () => {
  at("/sessions");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "unauthorized" }, { status: 401 }));
  await expect(api("/api/me")).rejects.toMatchObject({ status: 401 });
  expect(assign).toHaveBeenCalledWith("/login?next=%2Fsessions");
});

test("sign-in goes back only to a path on this site", () => {
  expect(nextPath("/connect?client_id=a")).toBe("/connect?client_id=a");
  for (const bad of [null, "", "https://evil.test", "//evil.test", "/\\evil.test", "javascript:alert(1)"]) expect(nextPath(bad)).toBe("/sessions");
});

test("a 401 on the login and setup pages is shown, not redirected", async () => {
  for (const page of ["/login", "/setup"]) {
    at(page);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "wrong email or password" }, { status: 401 }));
    await expect(api("/auth/login", { method: "POST" })).rejects.toMatchObject({ status: 401, message: "wrong email or password" });
  }
  expect(assign).not.toHaveBeenCalled();
});

test("a wrong current password is a form error, not a sign-out", async () => {
  at("/settings");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "current password is wrong" }, { status: 401 }));
  await expect(api("/api/me/password", { method: "PUT" })).rejects.toMatchObject({ status: 401, message: "current password is wrong" });
  expect(assign).not.toHaveBeenCalled();
});

test("adding a passkey with an old sign-in is a form error, not a sign-out", async () => {
  at("/settings");
  for (const path of ["/auth/passkey/register/begin", "/auth/passkey/register/finish?name=Laptop"]) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "sign in again to add a passkey" }, { status: 401 }));
    await expect(api(path, { method: "POST" })).rejects.toMatchObject({ status: 401, message: "sign in again to add a passkey" });
  }
  expect(assign).not.toHaveBeenCalled();
});

test("a network failure becomes an ApiError", async () => {
  at("/sessions");
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  await expect(api("/api/projects")).rejects.toMatchObject({ status: 503, message: "The recording API is unavailable." });
});
