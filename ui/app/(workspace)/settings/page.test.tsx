// @vitest-environment jsdom

import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));

import { ApiError } from "@/lib/http";
import { renderInWorkspace } from "../test-workspace";
import AccountPage from "./page";

const assign = vi.fn();
const passkeys = [{ id: "cred-1", name: "MacBook Touch ID", created_at: "2026-10-14T10:00:00Z" }];

beforeEach(() => {
  vi.stubGlobal("location", { ...window.location, pathname: "/settings", assign });
  vi.stubGlobal("PublicKeyCredential", { parseCreationOptionsFromJSON: (o: unknown) => ({ parsed: o }), parseRequestOptionsFromJSON: () => ({}) });
});

afterEach(() => {
  cleanup();
  api.mockReset();
  assign.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function answer(routes: Record<string, unknown> = {}) {
  api.mockImplementation(async (path: string) => {
    if (path === "/api/me/passkeys") return passkeys;
    if (path === "/api/me/connections" && !(path in routes)) return [];
    if (!(path in routes)) throw new Error("Unexpected API request " + path);
    const value = routes[path];
    if (value instanceof Error) throw value;
    return value;
  });
}

const renderAccount = () => renderInWorkspace(<AccountPage />, { url: "/settings" });

test("changing the password sends the current and new password", async () => {
  answer({ "/api/me/password": undefined });
  renderAccount();
  fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new password" } });
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  expect((await screen.findByText(/Password changed/)).getAttribute("role")).toBe("status");
  expect(api).toHaveBeenCalledWith("/api/me/password", {
    method: "PUT", body: JSON.stringify({ current: "old password", password: "new password" }),
  });
});

test("a wrong current password is shown under that field", async () => {
  answer({ "/api/me/password": new ApiError(401, "current password is wrong") });
  renderAccount();
  fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "nope nope" } });
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new password" } });
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  const current = screen.getByLabelText("Current password");
  await waitFor(() => expect(current.getAttribute("aria-invalid")).toBe("true"));
  expect(document.getElementById(current.getAttribute("aria-describedby")!)?.textContent).toBe("Current password is wrong.");
});

test("password errors show under the field and update as you type", async () => {
  answer();
  renderAccount();
  const next = screen.getByLabelText("New password");
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  expect((await screen.findByText("Enter your current password.")).id).toBe("account-current-error");
  expect(screen.getByText("Use at least 8 characters.").id).toBe("account-password-error");
  expect(api).not.toHaveBeenCalledWith("/api/me/password", expect.anything());
  fireEvent.change(next, { target: { value: "short" } });
  await screen.findByText("Use at least 8 characters.");
  fireEvent.change(next, { target: { value: "long enough" } });
  await waitFor(() => expect(screen.queryByText("Use at least 8 characters.")).toBeNull());
  expect(next.getAttribute("aria-invalid")).toBeNull();
});

test("a passkey is listed with its date and can be removed", async () => {
  answer({ "/api/me/passkeys/cred-1": undefined });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderAccount();
  const list = await screen.findByRole("list", { name: "Your passkeys" });
  expect(list.textContent).toContain("MacBook Touch ID");
  expect(list.textContent).toContain("Added Oct 14, 2026");
  fireEvent.click(within(list).getByRole("button", { name: "Remove MacBook Touch ID" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/me/passkeys/cred-1", { method: "DELETE" }));
});

test("adding a passkey runs the browser ceremony and names it", async () => {
  const create = vi.fn(async () => ({ toJSON: () => ({ id: "new-cred" }) }));
  vi.stubGlobal("navigator", { ...navigator, credentials: { create } });
  answer({
    "/auth/passkey/register/begin": { publicKey: { challenge: "abc" } },
    "/auth/passkey/register/finish?name=Work+laptop": { id: "new-cred", name: "Work laptop", created_at: "2026-12-11T10:00:00Z" },
  });
  renderAccount();
  fireEvent.change(await screen.findByLabelText("Name for the new passkey"), { target: { value: "Work laptop" } });
  fireEvent.click(screen.getByRole("button", { name: "Add passkey" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/auth/passkey/register/finish?name=Work+laptop",
    { method: "POST", body: JSON.stringify({ id: "new-cred" }) }));
  expect(create).toHaveBeenCalledWith({ publicKey: { parsed: { challenge: "abc" } } });
});

test("an old sign-in asks to sign in again before adding a passkey", async () => {
  answer({
    "/auth/passkey/register/begin": new ApiError(401, "sign in again to add a passkey"),
    "/auth/logout": undefined,
  });
  renderAccount();
  fireEvent.change(await screen.findByLabelText("Name for the new passkey"), { target: { value: "Work laptop" } });
  fireEvent.click(screen.getByRole("button", { name: "Add passkey" }));
  expect((await screen.findByRole("alert")).textContent).toContain("sign in again to add a passkey");
  fireEvent.click(screen.getByRole("button", { name: "Sign in again" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/login"));
  expect(api).toHaveBeenCalledWith("/auth/logout", { method: "POST" });
});

test("a browser without passkeys gets a note instead of the Add button", async () => {
  vi.stubGlobal("PublicKeyCredential", undefined);
  answer();
  renderAccount();
  await screen.findByText("MacBook Touch ID");
  expect(screen.queryByRole("button", { name: "Add passkey" })).toBeNull();
  expect(screen.getByText(/This browser cannot create passkeys/)).toBeTruthy();
});

test("sign out everywhere ends every session and goes to the login page", async () => {
  answer({ "/auth/logout-everywhere": undefined });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderAccount();
  fireEvent.click(screen.getByRole("button", { name: "Sign out everywhere" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/login"));
  expect(api).toHaveBeenCalledWith("/auth/logout-everywhere", { method: "POST" });
});

test("connected AI tools are listed and can be disconnected", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  answer({
    "/api/me/connections": [{ id: "g1", name: "Claude Code", scopes: ["read", "change"], created_at: "2026-12-13T10:00:00Z", last_used: "2026-12-13T11:00:00Z" }],
    "/api/me/connections/g1": undefined,
  });
  renderAccount();
  const list = await screen.findByRole("list", { name: "Connected AI tools" });
  expect(within(list).getByText("Claude Code")).toBeTruthy();
  expect(within(list).getByText(/Read, Change/)).toBeTruthy();
  fireEvent.click(within(list).getByRole("button", { name: "Disconnect Claude Code" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/me/connections/g1", { method: "DELETE" }));
});
