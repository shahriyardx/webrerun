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
