import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
vi.mock("@ory/nextjs/middleware", () => ({ createOryMiddleware: vi.fn() }));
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
