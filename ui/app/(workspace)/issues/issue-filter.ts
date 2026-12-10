export type IssueStatus = "open" | "resolved" | "ignored";

export type Issue = {
  id: string;
  message: string;
  status: IssueStatus;
  first_seen: number;
  last_seen: number;
  session_id: string;
  replay_offset: number;
  occurrences: number;
  sessions: number;
  affected_users: number;
};

export type IssueSort = "last_seen" | "first_seen" | "occurrences" | "affected_users" | "sessions";

/**
 * The API returns one page sorted by last seen, so status, search and sort are
 * applied here. `kept` issues stay in the list after a status change until the
 * tab changes, so the row can still be undone in place.
 */
export function visibleIssues(issues: Issue[], { status, query, sort, desc, kept = new Set<string>() }: {
  status: IssueStatus; query: string; sort: IssueSort; desc: boolean; kept?: Set<string>;
}) {
  const needle = query.trim().toLowerCase();
  return issues
    .filter((issue) => (issue.status === status || kept.has(issue.id)) && issue.message.toLowerCase().includes(needle))
    .sort((a, b) => desc ? b[sort] - a[sort] : a[sort] - b[sort]);
}

export function ago(value: number, now: number) {
  const minutes = Math.floor((now - value) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  return Math.floor(minutes / 1440) + "d ago";
}

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const time = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

/** "Today 14:22" or "Dec 7, 18:02", in UTC like the rest of the app. */
export function shortTime(value: number, now: number) {
  const date = day.format(value);
  return (date === day.format(now) ? "Today" : date + ",") + " " + time.format(value);
}
