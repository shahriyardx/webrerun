import { expect, test } from "vitest";

import { parseVisit, visitFromFilters, visitOffset, visitParam } from "./visit";

test("finds the Visited URL search in flat filters and in the query builder", () => {
  expect(visitFromFilters({ url: "/premium/purchase" })).toEqual({ o: "contains", v: "/premium/purchase" });
  const q = JSON.stringify({ m: "all", c: [{ f: "browser", o: "is", v: "Chrome" }, { m: "any", c: [{ f: "url", o: "starts_with", v: "/checkout" }] }] });
  expect(visitFromFilters({ q })).toEqual({ o: "starts_with", v: "/checkout" });
  expect(visitFromFilters({ q: JSON.stringify({ m: "all", c: [{ f: "url", o: "not_contains", v: "/x" }] }) })).toBeNull();
  expect(visitFromFilters({ q: JSON.stringify({ m: "all", not: true, c: [{ f: "url", o: "contains", v: "/x" }] }) })).toBeNull();
  expect(visitFromFilters({ browser: "Chrome" })).toBeNull();
});

test("round-trips the link parameter and finds the first matching visit", () => {
  const visit = parseVisit(visitParam({ o: "contains", v: "/Premium/purchase?x=1" }))!;
  expect(visit).toEqual({ o: "contains", v: "/Premium/purchase?x=1" });
  expect(parseVisit("drop:/x")).toBeNull();
  const pages = [
    { ts: 9_000, url: "https://ccbot.app/premium/purchase?x=1", title: "" },
    { ts: 5_000, url: "https://ccbot.app/premium", title: "" },
    { ts: 7_000, url: "https://ccbot.app/premium/purchase?x=1&y=2", title: "" },
  ];
  expect(visitOffset(visit, pages, 1_000)).toBe(6_000);
  expect(visitOffset({ o: "is", v: "/premium" }, pages, 1_000)).toBe(4_000);
  expect(visitOffset({ o: "starts_with", v: "/nowhere" }, pages, 1_000)).toBeNull();
});
