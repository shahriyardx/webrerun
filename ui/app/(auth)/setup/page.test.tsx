// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));

import SetupPage from "./page";

afterEach(() => { cleanup(); api.mockReset(); });

function renderSetup() {
  render(
    <MemoryRouter initialEntries={["/setup"]}>
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/login" element={<p>Login page</p>} />
        <Route path="/sessions" element={<p>Sessions page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

test("setup redirects away when an admin already exists", async () => {
  api.mockResolvedValue({ needed: false });
  renderSetup();
  await screen.findByText("Login page");
});

test("setup creates the owner, who is then signed in", async () => {
  api.mockImplementation(async (path: string) => path === "/auth/setup" ? { needed: true } : undefined);
  renderSetup();
  fireEvent.change(await screen.findByLabelText("Email address"), { target: { value: "owner@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse" } });
  fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));
  await screen.findByText("Sessions page");
  expect(api).toHaveBeenLastCalledWith("/auth/setup", {
    method: "POST", body: JSON.stringify({ email: "owner@example.test", password: "correct horse" }),
  });
});

test("setup field errors show under their inputs and clear when fixed", async () => {
  api.mockResolvedValue({ needed: true });
  renderSetup();
  const password = await screen.findByLabelText("Password");
  fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));
  expect((await screen.findByText("Enter an email address.")).id).toBe("setup-email-error");
  expect(screen.getByText("Use at least 8 characters.").id).toBe("setup-password-error");
  expect(api).not.toHaveBeenCalledWith("/auth/setup", expect.objectContaining({ method: "POST" }));
  fireEvent.change(password, { target: { value: "x".repeat(73) } });
  await screen.findByText("Use at most 72 characters.");
  fireEvent.change(password, { target: { value: "correct horse" } });
  await waitFor(() => expect(screen.queryByText("Use at most 72 characters.")).toBeNull());
  expect(password.getAttribute("aria-invalid")).toBeNull();
});

test("a setup failure from the server shows above the button", async () => {
  const { ApiError } = await import("@/lib/http");
  api.mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method === "POST") throw new ApiError(409, "setup is already done");
    return { needed: true };
  });
  renderSetup();
  fireEvent.change(await screen.findByLabelText("Email address"), { target: { value: "owner@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse" } });
  fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));
  expect((await screen.findByRole("alert")).textContent).toBe("setup is already done");
});
