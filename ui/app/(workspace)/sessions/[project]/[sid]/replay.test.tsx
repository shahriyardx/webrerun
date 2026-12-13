// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock("rrweb-player", () => ({
  default: class Player {
    goto = goto;
    addEventListener() {}
    $set() {}
    $destroy() {}
    getMetaData() { return { startTime: 1000, totalTime: 3000 }; }
  },
}));

import { ReplayWorkspace } from "./replay";

// Node ships its own (empty) localStorage that hides jsdom's, so each test gets a small in-memory one.
beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  goto.mockClear();
});

test("a console row seeks the player and displays recorded HTML as text", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([
    { timestamp: 1000, type: 2, data: {} }, { timestamp: 4000, type: 3, data: {} },
  ]));
  const text = '<img src=x onerror="alert(1)">';
  const { container } = render(<ReplayWorkspace
    url="/api/sessions/example/session/events"
    startedAt={1000}
    duration={3000}
    initialTime={0}
    logs={[{ ts: 2200, level: "error", message: text }]}
    network={[]}
    pages={[]}
  />);
  await waitFor(() => expect(goto).toHaveBeenCalledWith(0, false));
  fireEvent.click(screen.getByRole("button", { name: "Show console and network, 1 problems" }));
  const log = screen.getByRole("button", { name: /img src=x/ });
  expect(log.textContent).toContain(text);
  expect(container.querySelector("img")).toBeNull();
  fireEvent.click(log);
  expect(goto).toHaveBeenLastCalledWith(1200, false);
});

test("timeline markers jump to the recorded error and failed request", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([
    { timestamp: 1000, type: 2, data: {} }, { timestamp: 4000, type: 3, data: {} },
  ]));
  const text = '<img src=x onerror="alert(1)">';
  const { container } = render(<ReplayWorkspace
    url="/api/sessions/example/session/events"
    startedAt={1000}
    duration={3000}
    initialTime={0}
    logs={[{ ts: 1750, level: "error", message: "Example error" }]}
    network={[{ ts: 2250, method: "GET", url: "/api/cart?x=1", status: 500, duration: 1, size: 0, error: "", request_body: "", response_body: "" }]}
    pages={[]}
    signals={[
      { ts: 1750, kind: "rage_click", name: "", properties: {}, value: 4, page_ts: 1000, url: "/cart" },
      { ts: 2250, kind: "dead_click", name: "", properties: {}, value: 0, page_ts: 1000, url: "/cart" },
      { ts: 3250, kind: "custom_event", name: "Checkout submitted", properties: { detail: text, signedIn: false }, value: 0, page_ts: 1000, url: "/cart" },
    ]}
  />);

  await waitFor(() => expect(goto).toHaveBeenCalledWith(0, false));
  // Signals have no timeline lane (the Signals tab lists them); errors and failed requests do.
  expect(screen.queryByRole("button", { name: /Rage click.*at/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Console error.*at/ }));
  expect(goto).toHaveBeenLastCalledWith(750, false);
  fireEvent.click(screen.getByRole("button", { name: /Failed request.*at/ }));
  expect(goto).toHaveBeenLastCalledWith(1250, false);
  expect(new URL(window.location.href).searchParams.get("t")).toBe("1250");
  const tab = screen.getByRole("tab", { name: /Signals/ });
  fireEvent.mouseDown(tab);
  fireEvent.click(tab);
  const details = screen.getByRole("tabpanel", { name: "Signals" });
  expect(within(details).getByText("Checkout submitted")).toBeTruthy();
  expect(within(details).getByText(text)).toBeTruthy();
  expect(within(details).getByText("false")).toBeTruthy();
  expect(container.querySelector("img")).toBeNull();
});

test("a marker chosen while playback loads seeks on the loaded player timeline", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const response = Promise.withResolvers<Response>();
  vi.spyOn(globalThis, "fetch").mockReturnValue(response.promise);
  render(<ReplayWorkspace
    url="/api/sessions/example/session/events"
    startedAt={750}
    duration={3250}
    initialTime={0}
    logs={[{ ts: 2250, level: "error", message: "Example error" }]}
    network={[]}
    pages={[]}
  />);

  fireEvent.click(screen.getByRole("button", { name: /Console error.*at/ }));
  response.resolve(Response.json([
    { timestamp: 1000, type: 2, data: {} }, { timestamp: 4000, type: 3, data: {} },
  ]));

  await waitFor(() => expect(goto).toHaveBeenLastCalledWith(1250, false));
  expect(new URL(window.location.href).searchParams.get("t")).toBe("1250");
});

test("overlapping timeline markers expose both events", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([
    { timestamp: 1000, type: 2, data: {} }, { timestamp: 4000, type: 3, data: {} },
  ]));
  render(<ReplayWorkspace
    url="/api/sessions/example/session/events"
    startedAt={1000}
    duration={3000}
    initialTime={0}
    logs={[{ ts: 1200, level: "error", message: "Example error" }]}
    network={[{
      ts: 1201, method: "GET", url: "/example", status: 500, duration: 1, size: 0,
      error: "", request_body: "", response_body: "",
    }]}
    pages={[]}
  />);
  await waitFor(() => expect(goto).toHaveBeenCalledWith(0, false));
  fireEvent.click(screen.getByRole("button", { name: /2 markers in errors/i }));
  const cluster = screen.getByRole("dialog");
  expect(within(cluster).getByRole("button", { name: /Failed request/ })).toBeTruthy();
  fireEvent.click(within(cluster).getByRole("button", { name: /Console error/ }));
  expect(goto).toHaveBeenLastCalledWith(200, false);
});

test("Web Vitals show the latest measurement for each visit to the same URL", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([
    { timestamp: 1000, type: 2, data: {} }, { timestamp: 4000, type: 3, data: {} },
  ]));
  render(<ReplayWorkspace
    url="/api/sessions/example/session/events"
    startedAt={1000}
    duration={3000}
    initialTime={0}
    logs={[]}
    network={[]}
    pages={[
      { ts: 1000, url: "/checkout", title: "First visit" },
      { ts: 2900, url: "/checkout", title: "Second visit" },
    ]}
    signals={[
      { ts: 2600, kind: "lcp", name: "", properties: {}, value: 4500, page_ts: 1000, url: "/checkout" },
      { ts: 2300, kind: "lcp", name: "", properties: {}, value: 2200, page_ts: 1000, url: "/checkout" },
      { ts: 3650, kind: "cls", name: "", properties: {}, value: .08, page_ts: 2900, url: "/checkout" },
      { ts: 3850, kind: "inp", name: "", properties: {}, value: 500, page_ts: 2900, url: "/checkout" },
    ]}
  />);

  await waitFor(() => expect(goto).toHaveBeenCalledWith(0, false));
  fireEvent.click(screen.getByRole("button", { name: /INP.*at/ }));
  expect(goto).toHaveBeenLastCalledWith(2850, false);
  const panel = screen.getByRole("tabpanel", { name: "Pages" });
  const first = within(panel).getByRole("group", { name: "Web Vitals for First visit" });
  const second = within(panel).getByRole("group", { name: "Web Vitals for Second visit" });
  expect(within(first).getByText("4.5 s")).toBeTruthy();
  expect(within(first).getByText("Poor")).toBeTruthy();
  expect(within(first).queryByText("2.2 s")).toBeNull();
  expect(within(second).getByText("0.08")).toBeTruthy();
  expect(within(second).getByText("Good")).toBeTruthy();
  expect(within(second).getByText("500 ms")).toBeTruthy();
  expect(within(second).getByText("Needs improvement")).toBeTruthy();
});

test("the console and network panel starts hidden, opens on demand and is remembered", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([
    { timestamp: 1000, type: 2, data: {} }, { timestamp: 4000, type: 3, data: {} },
  ]));
  const replay = () => <ReplayWorkspace url="/api/sessions/example/session/events" startedAt={1000} duration={3000} initialTime={0}
    logs={[{ ts: 1200, level: "error", message: "Example error" }]} network={[]} pages={[]} />;
  const { unmount } = render(replay());
  expect(screen.queryByRole("region", { name: "Session activity" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Show console and network/ }));
  expect(screen.getByRole("region", { name: "Session activity" })).toBeTruthy();
  unmount();

  render(replay());
  expect(screen.getByRole("region", { name: "Session activity" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hide console and network" }));
  expect(screen.queryByRole("region", { name: "Session activity" })).toBeNull();
  expect(localStorage.getItem("webrerun.replay-activity")).toBe("closed");
});
