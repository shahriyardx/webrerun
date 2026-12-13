// @vitest-environment jsdom

import { cleanup, fireEvent, render as renderPlain, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, useLocation, type Location } from "react-router";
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

// Filters navigate with the router; the probe records where they went.
const seen: { location?: Location } = {};
function Probe() {
  const location = useLocation();
  useEffect(() => { seen.location = location; });
  return null;
}
const render = (ui: React.ReactElement) => renderPlain(<MemoryRouter initialEntries={["/sessions"]}>{ui}<Probe /></MemoryRouter>);
const pushed = () => {
  expect(seen.location!.pathname).toBe("/sessions");
  return Object.fromEntries(new URLSearchParams(seen.location!.search));
};

test("the Signals menu toggles a signal at once and keeps the other filters", () => {
  render(<Filters filters={{ project: project.id, errors: "1", url: "/cart" }} />);
  expect(screen.queryByRole("button", { name: "Slow pages" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Signals, 1 on" }));
  const errors = screen.getByRole("button", { name: "Errors" });
  expect(errors.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Slow pages" }).getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByRole("button", { name: "Rage clicks" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Dead clicks" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Slow pages" }));
  expect(pushed()).toEqual({ project: project.id, url: "/cart", errors: "1", slow: "true" });
  fireEvent.click(errors);
  expect(pushed()).toEqual({ project: project.id, url: "/cart" });
});

test("More filters opens the builder with old flat keys turned into conditions", () => {
  render(<Filters filters={{ project: project.id, url: "/checkout", errors: "true" }} />);
  fireEvent.click(screen.getByRole("button", { name: "More filters" }));
  const builder = screen.getByRole("region", { name: "Query builder" });
  expect(within(builder).getByLabelText("Value")).toHaveProperty("value", "/checkout");
  fireEvent.click(within(builder).getByRole("button", { name: "Apply" }));
  const q = JSON.stringify({ m: "all", c: [{ f: "url", o: "contains", v: "/checkout" }] });
  expect(pushed()).toEqual({ project: project.id, errors: "true", q });
});

test("a query shows one value chip per condition; each removes only itself, Clear all removes the query", () => {
  const q = JSON.stringify({ m: "all", c: [{ f: "device", o: "is", v: "mobile" }, { f: "url", o: "contains", v: "/checkout" }] });
  render(<Filters filters={{ project: project.id, q }} />);
  const chips = screen.getByRole("group", { name: "Query: Device type is mobile AND Visited URL contains /checkout" });
  expect(chips.textContent).toBe("Mobile/checkoutClear all");
  expect(within(chips).getByRole("button", { name: "Edit Device type is mobile" })).toBeTruthy();
  const href = within(chips).getByRole("link", { name: "Remove Visited URL contains /checkout" }).getAttribute("href")!;
  expect(JSON.parse(new URLSearchParams(href.split("?")[1]).get("q")!)).toEqual({ m: "all", c: [{ f: "device", o: "is", v: "mobile" }] });
  expect(screen.getByRole("link", { name: "Clear query" }).getAttribute("href")).toBe("/sessions?project=" + project.id);
});

test("a group becomes one chip, and a top-level any query is one chip that clears the query", () => {
  const grouped = JSON.stringify({ m: "all", c: [{ f: "device", o: "is", v: "mobile" }, { m: "any", c: [{ f: "has_errors", o: "did" }, { f: "request_status", o: "eq", v: 404 }] }] });
  const { unmount } = render(<Filters filters={{ project: project.id, q: grouped }} />);
  const chips = screen.getByRole("group", { name: /^Query: / });
  expect(chips.textContent).toContain("Console errorsor404");
  const link = within(chips).getByRole("link", { name: "Remove Had console errors OR Request status is 404" });
  expect(JSON.parse(new URLSearchParams(link.getAttribute("href")!.split("?")[1]).get("q")!)).toEqual({ m: "all", c: [{ f: "device", o: "is", v: "mobile" }] });
  unmount();

  const any = JSON.stringify({ m: "any", c: [{ f: "has_errors", o: "did" }, { f: "browser", o: "is", v: "Safari" }] });
  render(<Filters filters={{ project: project.id, q: any }} />);
  const one = screen.getByRole("group", { name: "Query: Had console errors OR Browser is Safari" });
  expect(within(one).getByRole("link", { name: "Remove Had console errors OR Browser is Safari" }).getAttribute("href")).toBe("/sessions?project=" + project.id);
});

test("set filters show as chips that remove only their own key", () => {
  render(<Filters filters={{ project: project.id, slow: "t", event: "checkout_started", browser: "Safari", min_seconds: "45" }} />);
  const chips = screen.getByRole("group", { name: "Applied filters" });
  expect(chips.textContent).toContain("checkout_started");
  expect(chips.textContent).toContain("≥ 45 s");
  const href = within(chips).getByRole("link", { name: "Remove Browser" }).getAttribute("href")!;
  expect(Object.fromEntries(new URLSearchParams(href.split("?")[1]))).toEqual({
    project: project.id, slow: "t", event: "checkout_started", min_seconds: "45",
  });
  const slow = within(chips).getByRole("link", { name: "Remove Slow pages" }).getAttribute("href")!;
  expect(Object.fromEntries(new URLSearchParams(slow.split("?")[1]))).toEqual({
    project: project.id, event: "checkout_started", browser: "Safari", min_seconds: "45",
  });
});

test("user search applies on Enter, and slash focuses it", async () => {
  render(<Filters filters={{ project: project.id, dead_clicks: "true", url: "/cart" }} />);
  const user = screen.getByRole<HTMLInputElement>("searchbox", { name: "User" });
  fireEvent.keyDown(document.body, { key: "/" });
  expect(document.activeElement).toBe(user);
  fireEvent.change(user, { target: { value: "maya@example.test" } });
  fireEvent.submit(user.form!);
  await waitFor(() => expect(pushed()).toEqual({ project: project.id, dead_clicks: "true", url: "/cart", user: "maya@example.test" }));
});

test("clearing the user search removes only that filter", async () => {
  render(<Filters filters={{ project: project.id, errors: "true", user: "maya@example.test" }} />);
  const user = screen.getByRole<HTMLInputElement>("searchbox", { name: "User" });
  expect(user.value).toBe("maya@example.test");
  fireEvent.change(user, { target: { value: "   " } });
  fireEvent.submit(user.form!);
  await waitFor(() => expect(pushed()).toEqual({ project: project.id, errors: "true" }));
});

test("date presets apply at once, and the default range sends neither date", () => {
  render(<Filters filters={{ project: project.id, from: "2026-12-01", to: "2026-12-09" }} />);
  fireEvent.click(screen.getByRole("button", { name: /Dec 1 – Dec 9/ }));
  fireEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
  expect(pushed()).toEqual({ project: project.id, from: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) });
  fireEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
  expect(pushed()).toEqual({ project: project.id });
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
  expect(first.textContent).toContain("3 pages");
  expect(first.textContent).not.toContain("/checkout");
  expect(second.textContent).toContain("Anonymous");
  expect(second.textContent).toContain("None");
  expect(second.textContent).toContain("Ended 1 min ago");
  expect(screen.getByText("Load more", { exact: false })).toBeTruthy();
});

test("on phones each row keeps a facts line: live, signals, device and pages", () => {
  const now = Date.now();
  const session: Session = {
    project_id: project.id, session_id: "abcdefghijklmnop", started_at: now - 120_000, last_seen: now - 30_000,
    user_id: "u1", name: "Maya Chen", email: "maya@example.test", browser: "Safari", os: "iOS", device: "mobile",
    width: 390, height: 844, pages: 2, errors: 1, failed: 0, bytes: 0, urls: ["https://shop.test/cart", "https://shop.test/checkout"], live: true,
  };
  render(<SessionTable initial={{ sessions: [session, { ...session, session_id: "qrstuvwxyz012345", errors: 0, live: false }], cursor: "" }}
    filters={{ project: project.id }} />);

  const [, first, second] = screen.getAllByRole("row");
  // Line one: the start time cell also carries the length under it.
  expect(within(first).getAllByRole("cell")[1].textContent).toContain("1m 30s");
  // Line two: the cells reordered for phones, in display order.
  const order = (cell: HTMLElement) => Number(/max-sm:order-(\d)/.exec(cell.className)?.[1] ?? 0);
  const facts = within(first).getAllByRole("cell").filter(order).sort((a, b) => order(a) - order(b));
  expect(facts.map((cell) => cell.textContent)).toEqual([
    expect.stringMatching(/^Live.*1 error/), expect.stringContaining("Safari · iOS"), expect.stringMatching(/^2 pages$/),
  ]);
  expect(within(facts[0]).getByText("Live", { exact: true })).toBeTruthy();
  // A session with nothing to flag drops the empty signals cell on phones.
  expect(within(second).getAllByRole("cell").find((cell) => cell.textContent === "None")?.className).toContain("max-sm:hidden");
});

test("a form inside a child popup submits on its own, not as a filter search", async () => {
  const { createPortal } = await import("react-dom");
  const own = vi.fn((event: React.FormEvent) => event.defaultPrevented);
  render(<Filters filters={{ project: project.id }}>
    {createPortal(<form aria-label="Child" onSubmit={own}><button>Go</button></form>, document.body)}
  </Filters>);
  fireEvent.submit(screen.getByRole("form", { name: "Child" }));
  expect(seen.location!.key).toBe("default"); // no navigation happened
  expect(own).toHaveReturnedWith(false);
});
