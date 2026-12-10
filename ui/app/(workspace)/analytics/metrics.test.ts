import { expect, test } from "vitest";

import { clickedElementLink, funnelSummary, percent, pictureTime } from "./metrics";

test("funnel summary picks the step with the highest drop rate", () => {
  const steps = [
    { path: "/a", reached: 100, dropped: 40, replays: [] },
    { path: "/b", reached: 60, dropped: 45, replays: [] },
    { path: "/c", reached: 15, dropped: 0, replays: [] },
  ];
  expect(funnelSummary(steps)).toEqual({ entered: 100, completed: 15, worst: 1 });
  expect(funnelSummary(steps.map((s) => ({ ...s, dropped: 0 }))).worst).toBe(-1);
  expect(percent(15, 100)).toBe("15.0");
  expect(percent(1, 3)).toBe("33.3");
  expect(percent(1, 0)).toBe("0.0");
});

test("an element row opens Sessions filtered by that element on the same page", () => {
  const link = clickedElementLink({ project: "123456789abc", from: "2026-12-09" }, "/cart",
    { text: "Apply", selector: "form.promo > button", tag: "button", clicks: 2, rage: 0, dead: 0 });
  const params = new URL(link, "https://x.test").searchParams;
  expect(link.startsWith("/sessions?")).toBe(true);
  expect(params.get("project")).toBe("123456789abc");
  expect(params.get("from")).toBe("2026-12-09");
  expect(JSON.parse(params.get("q")!)).toEqual({ m: "all", c: [
    { f: "clicked_element", o: "is", v: "form.promo > button" }, { f: "url", o: "contains", v: "/cart" },
  ] });
  const textOnly = clickedElementLink({ project: "p" }, "/", { text: "Buy", selector: "", tag: "", clicks: 1, rage: 0, dead: 0 });
  expect(JSON.parse(new URL(textOnly, "https://x.test").searchParams.get("q")!).c[0].v).toBe("Buy");
  expect(clickedElementLink({ project: "p" }, "/", { text: "", selector: "", tag: "", clicks: 1, rage: 0, dead: 0 })).toBe("");
});

test("the page picture is taken just before the snapshot click", () => {
  expect(pictureTime(1_000, 6_000, 10_000)).toBe(4_999);
  expect(pictureTime(1_000, 500, 10_000)).toBe(0);
  expect(pictureTime(1_000, 90_000, 10_000)).toBe(10_000);
});
