export function share(part: number, total: number) {
  return total > 0 ? part / total * 100 : null;
}

export function change(current: number | null, previous: number | null, unit: "percent" | "points" = "percent") {
  if (current === null || previous === null) return null;
  return unit === "points" ? current - previous : share(current - previous, previous);
}
