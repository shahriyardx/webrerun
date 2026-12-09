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
