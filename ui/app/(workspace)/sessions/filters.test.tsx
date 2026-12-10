// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import type { Project, Session } from "@/lib/models";
import { Filters } from "./filters";
import { SessionTable } from "./session-table";

vi.mock("./actions", () => ({ loadMore: vi.fn() }));
// Radix measures controls; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const project: Project = {
  id: "aaaa00000000", key: "", name: "Storefront", origins: [], sample_rate: 1,
  mask_inputs: true, network_bodies: false,
};

afterEach(cleanup);

const form = () => screen.getByRole("button", { name: "Search" }).closest("form")!;

test("add filter popover edits the same search form by category without navigating", () => {
  render(<Filters projects={[project]} filters={{
    project: project.id, user: "Taylor", url: "/cart?step=2", errors: "true",
  }} />);

  const trigger = screen.getByRole("button", { name: "Add filter" });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("checkbox", { name: "Has console errors" })).toBeNull();
  fireEvent.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");

  const errors = screen.getByRole("checkbox", { name: "Has console errors" });
  expect(errors.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("button", { name: /Activity/ }).textContent).toContain("1/5");
  fireEvent.click(errors);
  fireEvent.click(screen.getByRole("checkbox", { name: "Has failed requests" }));
  expect(screen.getByRole("button", { name: /Activity/ }).textContent).toContain("1/5");

  // Other categories stay mounted (so they submit) but only one is shown at a time.
  expect(screen.queryByRole("textbox", { name: "Visited URL" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Page & content/ }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Visited URL" }).value).toBe("/cart?step=2");
  expect(screen.queryByRole("checkbox", { name: "Has failed requests" })).toBeNull();

  fireEvent.change(screen.getByLabelText("Find a filter"), { target: { value: "browser" } });
  expect(screen.getByRole("textbox", { name: "Browser" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Visited URL" })).toBeNull();

  fireEvent.keyDown(screen.getByRole("dialog", { name: "Add filter" }), { key: "Escape" });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");

  const submitted = new FormData(form());
  expect(submitted.get("errors")).toBeNull();
  expect(submitted.get("failed")).toBe("true");
  expect(submitted.get("user")).toBe("Taylor");
  expect(submitted.get("url")).toBe("/cart?step=2");
  expect(submitted.get("project")).toBe(project.id);
});

test("applied filters become removable chips and saved values keep their validation", () => {
  render(<Filters projects={[project]} filters={{
    project: project.id, from: "2026-12-01", to: "2026-12-09", event: "Checkout:payment-submitted_v2.1",
    dead_clicks: "1", slow: "t", browser: "Safari", min_seconds: "15",
  }} />);

  const chips = screen.getByRole("group", { name: "Applied filters" });
  expect(chips.textContent).toContain("Safari");
  expect(chips.textContent).toContain("15 s");
  const remove = within(chips).getByRole("link", { name: "Remove Browser" }).getAttribute("href")!;
  expect(remove).toContain("min_seconds=15");
  expect(remove).not.toContain("browser");
  expect(within(chips).getByRole("link", { name: "Clear filters" }).getAttribute("href")).toBe("/sessions?project=" + project.id);
  expect(screen.getByRole("button", { name: /Custom/ }).textContent).toContain("Dec 1 – Dec 9 · UTC");

  expect(Object.fromEntries(new FormData(form()))).toMatchObject({
    event: "Checkout:payment-submitted_v2.1", dead_clicks: "true", slow: "true",
    browser: "Safari", min_seconds: "15", from: "2026-12-01", to: "2026-12-09",
  });
  fireEvent.click(screen.getByRole("button", { name: "Add filter" }));
  fireEvent.click(screen.getByRole("button", { name: /Page & content/ }));
  const event = screen.getByRole<HTMLInputElement>("textbox", { name: "Exact event name" });
  expect(event.checkValidity()).toBe(true);
  event.value = "two words";
  expect(event.checkValidity()).toBe(false);
});

test("date presets fill from and to, and the default range sends neither", () => {
  render(<Filters projects={[project]} filters={{ project: project.id }} />);
  expect(screen.queryByRole("link", { name: "Clear filters" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Last 7 days/ }));
  fireEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
  const values = new FormData(form());
  expect(values.get("to")).toBe(new Date().toISOString().slice(0, 10));
  expect(values.get("from")).toBe(new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10));
  fireEvent.click(screen.getByRole("button", { name: /Last 30 days/ }));
  fireEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
  expect(new FormData(form()).get("from")).toBeNull();
});

test("session rows show signals, device, and a watch link to the replay", () => {
  const now = Date.now();
  const session: Session = {
    project_id: project.id, session_id: "abcdefghijklmnop", started_at: now - 120_000, last_seen: now - 30_000,
    user_id: "u1", name: "Maya Chen", email: "maya@example.test", browser: "Chrome", os: "macOS", device: "mobile",
    width: 393, height: 852, pages: 3, errors: 2, failed: 1, bytes: 0, urls: ["https://shop.test/", "https://shop.test/checkout"], live: true,
  };
  render(<SessionTable initial={{ sessions: [session, { ...session, session_id: "qrstuvwxyz012345", name: "", email: "", user_id: "", errors: 0, failed: 0, live: false, last_seen: now - 90_000 }], cursor: "next" }}
    filters={{ project: project.id }} />);

  const [, first, second] = screen.getAllByRole("row");
  expect(within(first).getByRole("link", { name: "Maya Chen" }).getAttribute("href")).toBe("/sessions/" + project.id + "/abcdefghijklmnop");
  expect(within(first).getByRole("link", { name: /Watch live/ }).getAttribute("href")).toBe("/sessions/" + project.id + "/abcdefghijklmnop");
  expect(first.textContent).toContain("2 errors");
  expect(first.textContent).toContain("1 failed");
  expect(first.textContent).toContain("Live now");
  expect(first.textContent).toContain("Chrome · macOS");
  expect(first.textContent).toContain("/checkout");
  expect(second.textContent).toContain("Anonymous");
  expect(second.textContent).toContain("None");
  expect(second.textContent).toContain("Ended 1 min ago");
  expect(screen.getByText("Load more", { exact: false })).toBeTruthy();
});
