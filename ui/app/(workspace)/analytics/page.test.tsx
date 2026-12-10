import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import AnalyticsPage from "./page";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/api", () => ({ api, ApiError: class extends Error {} }));

const project = { id: "123456789abc", name: "Shop", origins: ["https://shop.example.test"] };
const grid = Array.from({ length: 12 }, (_, r) => Array.from({ length: 20 }, (_, c) => (r === 8 && c === 16 ? 9 : 0)));

async function renderAnalytics(searchParams: Record<string, string | string[]>) {
  api.mockReset();
  api.mockImplementation(async (path: string) => {
    if (path === "/api/projects") return [project];
    if (path.startsWith("/api/analytics/funnel?")) return [
      { path: "/products", reached: 100, dropped: 40, replays: ["s1"] },
      { path: "/cart", reached: 60, dropped: 45, replays: ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"] },
      { path: "/thanks", reached: 15, dropped: 0, replays: [] },
    ];
    if (path.startsWith("/api/analytics/click-map?")) return { grid, clicks: 9, sessions: 3, sample: 4 };
    if (path.startsWith("/api/overview?")) return { pages: [{ url: "/cart", views: 12 }] };
    throw new Error("Unexpected API request " + path);
  });
  return renderToStaticMarkup(await AnalyticsPage({ searchParams: Promise.resolve(searchParams), params: Promise.resolve({}) }));
}

test("funnel results show KPIs, the worst step and drop-off replays", async () => {
  const html = await renderAnalytics({ project: project.id, step: ["/products", "/cart", "/thanks"], days: "30" });
  expect(api).toHaveBeenCalledWith("/api/analytics/funnel?project=123456789abc&days=30&step=%2Fproducts&step=%2Fcart&step=%2Fthanks");
  expect(html).toContain("Biggest drop-off");
  expect(html).toContain("75.0<small"); // 45 of 60 left after /cart
  expect(html).toContain('href="/sessions/123456789abc/aaaaaaaaaaaaaaaa"');
  expect(html.match(/name="step"/g)).toHaveLength(3);
});

test("click map links frustration filters to Sessions for the same page", async () => {
  const html = await renderAnalytics({ project: project.id, view: "click-map", path: "/cart", days: "1" });
  expect(html).toContain('aria-label="Click density across the viewport for /cart"');
  expect(html).toContain("/sessions?project=123456789abc&amp;from=");
  expect(html).toMatch(/url=%2Fcart&amp;rage_clicks=true/);
  expect(html).toContain("shop.example.test");
});

test("empty funnel invites building a journey without calling the API", async () => {
  const html = await renderAnalytics({ project: project.id });
  expect(html).toContain("Map a journey to see where people leave");
  expect(api).not.toHaveBeenCalledWith(expect.stringContaining("/api/analytics/"));
});
