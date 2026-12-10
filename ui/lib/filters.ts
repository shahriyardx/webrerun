const keys = [
  "project", "user", "from", "to", "url", "log", "browser", "os", "errors", "failed", "min_seconds",
  "rage_clicks", "dead_clicks", "slow", "event", "q",
] as const;
export type SessionFilters = Partial<Record<(typeof keys)[number], string>>;

export function sessionFilters(query: Record<string, string | string[] | undefined>): SessionFilters {
  const result: SessionFilters = {};
  for (const key of keys) {
    const value = query[key];
    const first = Array.isArray(value) ? value[0] : value;
    if (first) result[key] = first;
  }
  return result;
}

export function sessionQuery(filters: SessionFilters, cursor?: string) {
  const result = new URLSearchParams();
  for (const key of keys) {
    const value = filters[key];
    if (value) result.set(key, value);
  }
  if (cursor) result.set("cursor", cursor);
  return result.toString();
}
