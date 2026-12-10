import { expect, test } from "vitest";

import { ago, shortTime, visibleIssues, type Issue } from "./issue-filter";

const issue = (id: string, message: string, status: Issue["status"], last_seen: number, occurrences: number): Issue => ({
  id, message, status, first_seen: 1, last_seen, session_id: "s", replay_offset: 0, occurrences, sessions: 1, affected_users: 0,
});

const issues = [
  issue("a", "TypeError: card", "open", 300, 5),
  issue("b", "ChunkLoadError", "open", 200, 50),
  issue("c", "TypeError: Failed to fetch", "resolved", 100, 9),
];

test("filters by status and search, then sorts client-side", () => {
  const ids = (list: Issue[]) => list.map(({ id }) => id);
  expect(ids(visibleIssues(issues, { status: "open", query: "", sort: "last_seen", desc: true }))).toEqual(["a", "b"]);
  expect(ids(visibleIssues(issues, { status: "open", query: "", sort: "occurrences", desc: true }))).toEqual(["b", "a"]);
  expect(ids(visibleIssues(issues, { status: "open", query: "", sort: "last_seen", desc: false }))).toEqual(["b", "a"]);
  expect(ids(visibleIssues(issues, { status: "open", query: " typeerror ", sort: "last_seen", desc: true }))).toEqual(["a"]);
  expect(ids(visibleIssues(issues, { status: "resolved", query: "", sort: "last_seen", desc: true }))).toEqual(["c"]);
  // A just-resolved issue stays in the open tab until the tab changes.
  expect(ids(visibleIssues(issues, { status: "open", query: "", sort: "last_seen", desc: true, kept: new Set(["c"]) }))).toEqual(["a", "b", "c"]);
});

test("formats relative and short UTC times", () => {
  const now = Date.UTC(2026, 11, 10, 14, 25);
  expect(ago(now - 3 * 60_000, now)).toBe("3m ago");
  expect(ago(now - 2 * 3_600_000, now)).toBe("2h ago");
  expect(ago(now - 6 * 86_400_000, now)).toBe("6d ago");
  expect(shortTime(Date.UTC(2026, 11, 10, 14, 22), now)).toBe("Today 14:22");
  expect(shortTime(Date.UTC(2026, 11, 7, 18, 2), now)).toBe("Dec 7, 18:02");
});
