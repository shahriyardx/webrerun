// @vitest-environment jsdom

import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { renderInWorkspace } from "../test-workspace";
import AnalyticsPage from "./page";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));
// Radix measures controls; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

afterEach(cleanup);

const project = { id: "123456789abc", name: "Shop", origins: ["https://shop.example.test"] };
const clickMap = {
  clicks: 9, sessions: 3, rage: 2, dead: 1,
  points: [{ kind: "click", x: 0.5, y: 0.25, n: 9 }, { kind: "rage_click", x: 0.5, y: 0.25, n: 2 }],
  elements: [
    { text: "Apply", selector: "form.promo > button", tag: "button", clicks: 6, rage: 2, dead: 0 },
    { text: "", selector: "input#promo", tag: "input", clicks: 3, rage: 0, dead: 1 },
  ],
  snapshot: { session: "aaaaaaaaaaaaaaaa", ts: 1765375320000 },
};
const noClicks = { clicks: 0, sessions: 0, rage: 0, dead: 0, points: [], elements: [] };

async function renderAnalytics(searchParams: Record<string, string | string[]>, ready: string) {
  api.mockReset();
  api.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/analytics/funnel?")) return [
      { path: "/products", reached: 100, dropped: 40, replays: ["s1"] },
      { path: "/cart", reached: 60, dropped: 45, replays: ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"] },
      { path: "/thanks", reached: 15, dropped: 0, replays: [] },
    ];
    if (path.startsWith("/api/analytics/click-map?")) return path.includes("path=%2Fnowhere") ? noClicks : clickMap;
    if (path.startsWith("/api/overview?")) return { pages: [{ url: "/cart", views: 12 }] };
    throw new Error("Unexpected API request " + path);
  });
  const query = new URLSearchParams(Object.entries(searchParams).flatMap(([key, value]) => [value].flat().map((v) => [key, v])));
  const { container } = renderInWorkspace(<AnalyticsPage />, { url: "/analytics?" + query, projects: [project] });
  await screen.findByText(ready, { exact: false });
  return container.innerHTML;
}

test("funnel results show KPIs, the worst step and drop-off replays", async () => {
  const html = await renderAnalytics({ project: project.id, step: ["/products", "/cart", "/thanks"], days: "30" }, "Conversion funnel");
  expect(api).toHaveBeenCalledWith("/api/analytics/funnel?project=123456789abc&days=30&step=%2Fproducts&step=%2Fcart&step=%2Fthanks", expect.anything());
  expect(html).toContain("Biggest drop-off");
  expect(html).toContain("75.0<small"); // 45 of 60 left after /cart
  expect(html).toContain('href="/sessions/123456789abc/aaaaaaaaaaaaaaaa"');
  expect(html.match(/name="step"/g)).toHaveLength(3);
});

test("click map lists the most clicked elements and links them to Sessions", async () => {
  const html = await renderAnalytics({ project: project.id, view: "click-map", path: "/cart", days: "1", device: "mobile" }, "Most clicked elements");
  expect(api).toHaveBeenCalledWith("/api/analytics/click-map?project=123456789abc&days=1&path=%2Fcart&device=mobile", expect.anything());
  expect(html).toContain("Most clicked elements");
  expect(html).toContain("form.promo &gt; button");
  expect(html).toContain("No text (form field)");
  expect(html).toContain("2 rage");
  expect(html).toContain("from 3 mobile sessions");
  expect(html).toMatch(/href="\/sessions\?project=123456789abc&amp;from=[0-9-]+&amp;q=[^"]*clicked_element/);
  expect(html).toContain('value="mobile"');
  expect(html).toContain("shop.example.test");
});

test("click map explains when a page has no clicks", async () => {
  const html = await renderAnalytics({ project: project.id, view: "click-map", path: "/nowhere" }, "No desktop clicks on");
  expect(api).toHaveBeenCalledWith("/api/analytics/click-map?project=123456789abc&days=7&path=%2Fnowhere&device=desktop", expect.anything());
  expect(html).toContain("No desktop clicks on");
});

test("empty funnel invites building a journey without calling the API", async () => {
  const html = await renderAnalytics({ project: project.id }, "Map a journey to see where people leave");
  expect(html).toContain("Map a journey to see where people leave");
  await waitFor(() => expect(api).not.toHaveBeenCalledWith(expect.stringContaining("/api/analytics/"), expect.anything()));
});

test("the click map picture loads its snapshot from the replay events API", async () => {
  const fetch = vi.fn(async () => new Response("[]", { headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetch);
  try {
    await renderAnalytics({ project: project.id, view: "click-map", path: "/cart", days: "1" }, "Most clicked elements");
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions/123456789abc/aaaaaaaaaaaaaaaa/events", expect.anything()));
  } finally {
    vi.unstubAllGlobals();
  }
});
