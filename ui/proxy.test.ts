import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
vi.mock("@ory/nextjs/middleware", () => ({ createOryMiddleware: () => async () => new Response(null, { status: 200 }) }));
import { proxy } from "./proxy";

test("a protected route redirects to login when there is no session cookie", async () => {
  const response = await proxy(new NextRequest("http://localhost:3000/sessions"));
  expect(response.headers.get("location")).toBe("http://localhost:3000/login");
});

test("the setup route is public and renders with a nonce policy", async () => {
  const response = await proxy(new NextRequest("http://localhost:3000/setup"));
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("content-security-policy")).toMatch(/script-src 'self' 'nonce-/);
});

test("the public login proxy limits password submissions for a trusted client IP", async () => {
  vi.stubEnv("WR_TRUST_PROXY", "true");
  try {
    for (let i = 0; i < 13; i++) {
      const request = new NextRequest("http://localhost:3000/.ory/self-service/login", {
        method: "POST", headers: { "X-Forwarded-For": "198.18.0.42" },
      });
      const response = await proxy(request);
      expect(response.status).toBe(i < 12 ? 200 : 429);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

test("without a trusted proxy the login limit applies per flow, so one flow cannot lock out another", async () => {
  const login = (flow: string) => proxy(new NextRequest("http://localhost:3000/.ory/self-service/login?flow=" + flow, { method: "POST" }));
  for (let i = 0; i < 13; i++) {
    expect((await login("attacker")).status).toBe(i < 12 ? 200 : 429);
  }
  expect((await login("admin")).status).toBe(200);
});

test("a flow id in the link moves into a cookie scoped to that page, and the link drops it", async () => {
  const id = "9bf90bab-1fdd-4d57-9b38-149d3b8dba2b";
  const response = await proxy(new NextRequest("http://localhost:3000/login?flow=" + id + "&return_to=%2Foverview"));
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("http://localhost:3000/login?return_to=%2Foverview");
  const cookie = response.headers.get("set-cookie") ?? "";
  expect(cookie).toContain("wr_flow=" + id);
  expect(cookie).toMatch(/Path=\/login/);
  expect(cookie).toMatch(/HttpOnly/i);
});

test("a malformed flow id is dropped instead of stored", async () => {
  const response = await proxy(new NextRequest("http://localhost:3000/recovery?flow=%3Cscript%3E"));
  expect(response.headers.get("location")).toBe("http://localhost:3000/recovery");
  expect(response.headers.get("set-cookie")).toBeNull();
});
