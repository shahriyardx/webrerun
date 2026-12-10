import { expect, test } from "vitest";
import { sessionFilters, sessionQuery } from "./filters";

test("session filters round-trip through a shareable URL", () => {
  const filters = { project: "aaaa00000000", user: "a+b@example.com", from: "2026-12-07",
    to: "2026-12-09", url: "/search?a=b", log: "<error>", browser: "Chrome", os: "Linux",
    errors: "true", failed: "true", min_seconds: "0",
  };
  const query = sessionQuery(filters);
  expect(sessionFilters(Object.fromEntries(new URLSearchParams(query)))).toEqual(filters);
  expect(sessionFilters({ user: ["first", "second"], arbitrary: "ignored" })).toEqual({ user: "first" });
});

test("pagination keeps every signal filter and the exact custom event name", () => {
  const filters = sessionFilters({
    project: "aaaa00000000",
    errors: "true",
    rage_clicks: "true",
    dead_clicks: "true",
    slow: "true",
    event: "Checkout:payment-submitted_v2.1",
  });
  const query = new URLSearchParams(sessionQuery(filters, "next-page"));

  expect(Object.fromEntries(query)).toEqual({
    project: "aaaa00000000", errors: "true", rage_clicks: "true", dead_clicks: "true",
    slow: "true", event: "Checkout:payment-submitted_v2.1", cursor: "next-page",
  });
});
