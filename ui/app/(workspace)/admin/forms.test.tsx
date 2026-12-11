// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));

import { ApiError } from "@/lib/http";
import { MembersPanel, SettingsForm } from "./forms";

// Radix measures controls; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

afterEach(() => {
  cleanup();
  api.mockReset();
});

/** The error message an input points at, or null. */
const errorOf = (input: HTMLElement) => {
  const id = input.getAttribute("aria-describedby");
  return id ? document.getElementById(id)?.textContent ?? null : null;
};

test("recording settings show a range error under the field until it is fixed, then save numbers", async () => {
  api.mockResolvedValue(undefined);
  render(<SettingsForm settings={{ idle_minutes: 30, retention_days: 30, part_minutes: 30, part_mb: 50, session_mb: 200 }} />);
  const retention = screen.getByLabelText("Retention (days)");
  fireEvent.change(retention, { target: { value: "0" } });
  fireEvent.blur(retention);
  await waitFor(() => expect(errorOf(retention)).toBe("Retention must be between 1 and 3650 days."));
  expect(retention.getAttribute("aria-invalid")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
  fireEvent.change(retention, { target: { value: "29" } });
  await waitFor(() => expect(retention.getAttribute("aria-invalid")).toBeNull());
  expect(screen.queryByText("Retention must be between 1 and 3650 days.")).toBeNull();
  expect(api).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Increase idle timeout" }));
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
  expect((await screen.findByRole("status")).textContent).toBe("Settings saved.");
  expect(api).toHaveBeenCalledWith("/api/settings", {
    method: "PUT", body: JSON.stringify({ idle_minutes: 31, retention_days: 29, part_minutes: 30, part_mb: 50, session_mb: 200 }),
  });
});

const projects = [{ id: "aaaa00000000", name: "Shop" }];

function openAddMember() {
  render(<MembersPanel members={[]} projects={projects} currentId="me" />);
  fireEvent.click(screen.getByRole("button", { name: "Add member" }));
  return screen.getByRole("dialog", { name: "Add member" });
}

test("add member shows email errors under the field and sends the chosen role and projects", async () => {
  api.mockResolvedValue(undefined);
  const dialog = within(openAddMember());
  const email = dialog.getByLabelText("Email");
  fireEvent.change(email, { target: { value: "jane@" } });
  fireEvent.click(dialog.getByRole("button", { name: "Add member" }));
  await waitFor(() => expect(errorOf(email)).toBe("Enter a valid email address."));
  fireEvent.change(email, { target: { value: "jane@example.com" } });
  await waitFor(() => expect(errorOf(email)).toBeNull());

  const password = (dialog.getByLabelText("First password") as HTMLInputElement).value;
  fireEvent.click(dialog.getByRole("radio", { name: /^Admin/ }));
  fireEvent.click(dialog.getByRole("checkbox", { name: "Shop" }));
  fireEvent.click(dialog.getByRole("button", { name: "Add member" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api).toHaveBeenCalledWith("/api/admins", {
    method: "POST", body: JSON.stringify({ email: "jane@example.com", password, role: "admin", project_ids: ["aaaa00000000"] }),
  });
});

test("an email that already has an account is shown under the email field", async () => {
  api.mockRejectedValue(new ApiError(409, "identity already exists"));
  const dialog = within(openAddMember());
  const email = dialog.getByLabelText("Email");
  fireEvent.change(email, { target: { value: "jane@example.com" } });
  fireEvent.click(dialog.getByRole("button", { name: "Add member" }));
  await waitFor(() => expect(errorOf(email)).toBe("A member with this email already exists."));
  expect(screen.getByRole("dialog", { name: "Add member" })).toBeTruthy();
});

test("a member row shows the role and the projects together in its facts line", () => {
  render(<MembersPanel currentId="me" projects={[...projects, { id: "bbbb00000000", name: "Docs" }]} members={[
    { id: "o", traits: { email: "owner@example.com" }, role: "owner", project_ids: [] },
    { id: "v", traits: { email: "viewer@example.com" }, role: "viewer", project_ids: ["aaaa00000000", "bbbb00000000"] },
  ]} />);
  // The facts line holds the role cell (around the Role select) and the projects.
  const facts = (email: string) => {
    const row = screen.getAllByRole("listitem").find((item) => item.textContent?.includes(email))!;
    return within(row).getByLabelText("Role", { exact: true }).parentElement!.parentElement!;
  };
  expect(facts("owner@example.com").textContent).toMatch(/Owner.*All projects/);
  expect(facts("viewer@example.com").textContent).toMatch(/Viewer.*Shop.*Docs/);
  expect(facts("viewer@example.com").textContent).not.toContain("viewer@example.com");
});
