// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

import type { Session } from "@/lib/models";

const { useApi } = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("@/lib/use-api", () => ({ useApi }));

import { UserSessions, userSessionsQuery } from "./user-sessions";

afterEach(cleanup);

const base: Session = {
  project_id: "123456789abc", session_id: "a".repeat(32), started_at: Date.UTC(2026, 11, 16, 9), last_seen: Date.UTC(2026, 11, 16, 9, 2),
  user_id: "", name: "", email: "", browser: "Safari", os: "iOS", device: "mobile", width: 390, height: 844,
  pages: 3, errors: 0, failed: 0, bytes: 0, urls: [], live: false,
};

test("searches by user ID first, then email, and not at all for anonymous visitors", () => {
  const q = (session: Session) => new URLSearchParams(userSessionsQuery(session)).get("q");
  expect(q({ ...base, user_id: "u1", email: "a@b.co" })).toBe('{"m":"all","c":[{"f":"user","o":"is","v":"u1"}]}');
  expect(q({ ...base, email: "a@b.co" })).toBe('{"m":"all","c":[{"f":"email","o":"is","v":"a@b.co"}]}');
  expect(userSessionsQuery(base)).toBe("");
});

test("lists the person's other sessions, not this one, and hides when there are none", () => {
  const current = { ...base, user_id: "u1" };
  useApi.mockReturnValue({ data: { sessions: [current, { ...current, session_id: "b".repeat(32), errors: 2 }], cursor: "" } });
  render(<MemoryRouter><UserSessions session={current} /></MemoryRouter>);
  const rows = within(screen.getByRole("region", { name: "Other sessions by this user" })).getAllByRole("row");
  expect(rows).toHaveLength(2); // header + one other session
  expect(rows[1].textContent).toContain("2 errors");
  expect(screen.getByRole("link", { name: /See all in Sessions/ }).getAttribute("href")).toContain("q=");
  cleanup();

  useApi.mockReturnValue({ data: { sessions: [current], cursor: "" } });
  render(<MemoryRouter><UserSessions session={current} /></MemoryRouter>);
  expect(screen.queryByRole("region", { name: "Other sessions by this user" })).toBeNull();
});
