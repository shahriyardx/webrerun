import { expect, test, vi } from "vitest";
vi.mock("@/lib/api", () => ({ api: async () => ({ needed: false }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(url); },
}));
vi.mock("./actions", () => ({ setup: vi.fn() }));

import SetupPage from "./page";

test("setup redirects away when an admin already exists", async () => {
  await expect(SetupPage()).rejects.toThrow("/login");
});
