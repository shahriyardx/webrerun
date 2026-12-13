// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

import type { Issue } from "./issue-filter";
import { IssueList } from "./issue-list";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

afterEach(cleanup);

const now = Date.UTC(2026, 11, 11, 12);
const issue: Issue = {
  id: "issue-1", message: "TypeError: x is undefined", status: "open", first_seen: now - 3_600_000, last_seen: now - 120_000,
  session_id: "aaaaaaaaaaaaaaaa", replay_offset: 4000, occurrences: 2, sessions: 1, affected_users: 1,
};

test("the phone ⋮ menu resolves an open issue", async () => {
  api.mockResolvedValue({});
  render(<MemoryRouter><IssueList issues={[issue]} project="123456789abc" canManage plus="" now={now} newest="" older="" /></MemoryRouter>);
  const row = screen.getByRole("listitem");
  expect(row.textContent).toContain("2 events");
  expect(row.textContent).toContain("1 user");

  fireEvent.keyDown(within(row).getByRole("button", { name: "Issue actions" }), { key: "Enter" });
  expect(screen.getByRole("menuitem", { name: "Ignore" })).toBeTruthy();
  fireEvent.click(screen.getByRole("menuitem", { name: "Resolve" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/issues/123456789abc/issue-1", { method: "PUT", body: '{"status":"resolved"}' }));
  // Choosing an action must not also open the row's detail panel.
  expect(within(row).getByRole("button", { name: issue.message }).getAttribute("aria-expanded")).toBe("false");
});

test("the phone ⋮ menu reopens a resolved issue", async () => {
  api.mockResolvedValue({});
  render(<MemoryRouter><IssueList issues={[{ ...issue, status: "resolved" }]} project="123456789abc" canManage plus="" now={now} newest="" older="" /></MemoryRouter>);
  fireEvent.mouseDown(screen.getByRole("tab", { name: /Resolved/ }), { button: 0 });
  fireEvent.keyDown(within(screen.getByRole("listitem")).getByRole("button", { name: "Issue actions" }), { key: "Enter" });
  expect(screen.queryByRole("menuitem", { name: "Resolve" })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/issues/123456789abc/issue-1", { method: "PUT", body: '{"status":"open"}' }));
});

const many = ["a", "b", "c", "d"].map((id, index): Issue => ({ ...issue, id, message: "Error " + id, last_seen: now - index * 1000 }));
const renderMany = (issues = many) =>
  render(<MemoryRouter><IssueList issues={issues} project="123456789abc" canManage plus="" now={now} newest="" older="" /></MemoryRouter>);

test("ticked issues resolve together, and Shift-click ticks a range", async () => {
  api.mockReset();
  api.mockResolvedValue({});
  renderMany();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Error a" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Error c" }), { shiftKey: true });
  const bar = screen.getByRole("toolbar", { name: "Selected issues" });
  expect(bar.textContent).toContain("3 selected");
  expect(screen.queryByRole("searchbox", { name: "Search error messages" })).toBeNull();
  fireEvent.click(within(bar).getByRole("button", { name: "Resolve" }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
  for (const id of ["a", "b", "c"]) expect(api).toHaveBeenCalledWith("/api/issues/123456789abc/" + id, { method: "PUT", body: '{"status":"resolved"}' });
  await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Selected issues" })).toBeNull());
});

test("select all ticks the page, and Esc or Clear empties the selection", () => {
  renderMany();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all issues on this page" }));
  expect(screen.getByRole("toolbar", { name: "Selected issues" }).textContent).toContain("4 selected");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("toolbar", { name: "Selected issues" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Error b" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(screen.queryByRole("toolbar")).toBeNull();
});

test("a resolved issue leaves the open list right away", () => {
  const { rerender } = renderMany();
  rerender(<MemoryRouter><IssueList issues={many.map((i) => i.id === "a" ? { ...i, status: "resolved" } : i)} project="123456789abc" canManage plus="" now={now} newest="" older="" /></MemoryRouter>);
  expect(screen.queryByText("Error a")).toBeNull();
  expect(screen.getByText("Error b")).toBeTruthy();
});

test("viewers get no tick boxes", () => {
  render(<MemoryRouter><IssueList issues={many} project="123456789abc" canManage={false} plus="" now={now} newest="" older="" /></MemoryRouter>);
  expect(screen.queryByRole("checkbox")).toBeNull();
});
