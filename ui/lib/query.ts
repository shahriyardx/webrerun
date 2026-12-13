import type { SessionFilters } from "./filters";

export type Condition = { f: string; o: string; v?: string | number; k?: string };
export type Group = { m: "all" | "any"; not?: boolean; c: QueryNode[] };
export type QueryNode = Group | Condition;

// The same limits as internal/api/query.go.
export const queryLimits = { depth: 3, conditions: 20, bytes: 3000, text: 512 };
const namePattern = /^[A-Za-z0-9_.:-]{1,64}$/;

export type Field = {
  id: string;
  label: string;
  category: string;
  ops: string[];
  /** Operators that take no value. */
  bare?: string[];
  kind: "text" | "number" | "choice";
  unit?: string;
  min?: number;
  max?: number;
  choices?: string[];
  /** Needs a property name as well as a value. */
  key?: boolean;
  mono?: boolean;
  placeholder?: string;
};

export const categories = ["User", "Page & navigation", "Interaction", "Console & errors", "Network", "Custom events", "Device & environment", "Session"];

const textOps = ["is", "is_not", "contains", "not_contains", "starts_with", "ends_with"];
const happened = ["did", "did_not"];

// Mirrors queryFields in internal/api/query.go; query.test.ts pins both lists.
export const fields: Field[] = [
  { id: "user", label: "Name, email or ID", category: "User", ops: textOps, kind: "text", placeholder: "maya@acme.io" },
  { id: "email", label: "User email", category: "User", ops: ["is", "is_not", "contains", "ends_with"], kind: "text", placeholder: "@acme.io" },
  { id: "url", label: "Visited URL", category: "Page & navigation", ops: ["contains", "not_contains", "is", "starts_with"], kind: "text", mono: true, placeholder: "/checkout" },
  { id: "slow_page", label: "Slow page", category: "Page & navigation", ops: happened, bare: happened, kind: "text" },
  { id: "clicked_element", label: "Clicked element", category: "Interaction", ops: ["contains", "not_contains", "is"], kind: "text", mono: true, placeholder: "Add to cart" },
  { id: "rage_click", label: "Rage click", category: "Interaction", ops: [...happened, "on_page"], bare: happened, kind: "text", mono: true, placeholder: "/cart" },
  { id: "dead_click", label: "Dead click", category: "Interaction", ops: [...happened, "on_page"], bare: happened, kind: "text", mono: true, placeholder: "/cart" },
  { id: "has_errors", label: "Had console errors", category: "Console & errors", ops: happened, bare: happened, kind: "text" },
  { id: "error_count", label: "Console errors", category: "Console & errors", ops: ["gt", "lt"], kind: "number", min: 0, max: 100000 },
  { id: "console_error", label: "Console error message", category: "Console & errors", ops: ["contains", "not_contains"], kind: "text", mono: true, placeholder: "TypeError" },
  { id: "console_text", label: "Console log text", category: "Console & errors", ops: ["contains", "not_contains"], kind: "text", mono: true, placeholder: "timeout" },
  { id: "has_failed", label: "Had failed requests", category: "Network", ops: happened, bare: happened, kind: "text" },
  { id: "request_status", label: "Request status", category: "Network", ops: ["eq", "gte", "lt"], kind: "number", min: 100, max: 599, mono: true },
  { id: "request_url", label: "Request URL", category: "Network", ops: ["contains", "not_contains"], kind: "text", mono: true, placeholder: "/api/orders" },
  { id: "request_method", label: "Request method", category: "Network", ops: ["is"], kind: "choice", choices: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] },
  { id: "event", label: "Custom event", category: "Custom events", ops: happened, kind: "text", mono: true, placeholder: "checkout_started" },
  { id: "event_property", label: "Custom event property", category: "Custom events", ops: ["is", "contains"], kind: "text", key: true, mono: true, placeholder: "pro" },
  { id: "browser", label: "Browser", category: "Device & environment", ops: ["is", "is_not"], kind: "choice", choices: ["Chrome", "Safari", "Mobile Safari", "Firefox", "Edge", "Opera", "Samsung Browser", "Headless Chrome"] },
  { id: "os", label: "Operating system", category: "Device & environment", ops: ["is", "is_not"], kind: "choice", choices: ["Windows", "macOS", "iOS", "Android", "Linux", "ChromeOS"] },
  { id: "device", label: "Device type", category: "Device & environment", ops: ["is", "is_not"], kind: "choice", choices: ["desktop", "mobile", "tablet", "bot"] },
  { id: "length", label: "Session length", category: "Session", ops: ["gt", "lt"], kind: "number", unit: "s", min: 0, max: 604800 },
  { id: "pages", label: "Pages viewed", category: "Session", ops: ["gt", "lt"], kind: "number", unit: "pages", min: 0, max: 100000 },
];

export const fieldById = new Map(fields.map((field) => [field.id, field]));

export const operatorLabels: Record<string, string> = {
  is: "is", is_not: "is not", contains: "contains", not_contains: "does not contain", starts_with: "starts with",
  ends_with: "ends with", gt: "more than", lt: "less than", gte: "at least", eq: "is", did: "happened",
  did_not: "did not happen", on_page: "on page",
};

export const isGroup = (node: QueryNode): node is Group => "m" in node;

export const newCondition = (): Condition => ({ f: "url", o: "contains", v: "" });

export function conditionCount(group: Group): number {
  return group.c.reduce((sum, node) => sum + (isGroup(node) ? conditionCount(node) : 1), 0);
}

export function depth(group: Group): number {
  return 1 + Math.max(0, ...group.c.filter(isGroup).map(depth));
}

// The page renders whatever is in the link, so check the shape before trusting it; the server checks values.
function wellFormed(node: unknown): node is QueryNode {
  if (!node || typeof node !== "object") return false;
  const n = node as Record<string, unknown>;
  if ("m" in n) return (n.m === "all" || n.m === "any") && Array.isArray(n.c) && n.c.length > 0 && n.c.every(wellFormed);
  const field = typeof n.f === "string" ? fieldById.get(n.f) : undefined;
  return !!field && field.ops.includes(n.o as string) && ["undefined", "string", "number"].includes(typeof n.v);
}

export function decodeQuery(raw: string | undefined): Group | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return wellFormed(value) && isGroup(value) ? value : null;
  } catch {
    return null;
  }
}

export const encodeQuery = (group: Group) => JSON.stringify(group);

function describeCondition(condition: Condition): string {
  const field = fieldById.get(condition.f);
  const label = field?.label ?? condition.f;
  if (field?.bare?.includes(condition.o)) return condition.o === "did_not" ? "No " + label.toLowerCase() : label;
  if (condition.f === "event") return (condition.o === "did_not" ? "No event " : "Event ") + condition.v;
  if (condition.f === "event_property") return condition.k + " " + operatorLabels[condition.o] + " " + condition.v;
  return [label, operatorLabels[condition.o] ?? condition.o, condition.v, field?.unit].filter((part) => part !== undefined && part !== "").join(" ");
}

/**
 * The short text of a condition's chip: usually just the value ("Mobile", "/checkout", "404"),
 * with the operator only when it is not a plain match, and the field name only for counts and
 * yes/no filters. The chip's icon tells which filter it is; describeQuery gives the full words.
 */
export function conditionChip(condition: Condition): { text: string; mono?: boolean } {
  const field = fieldById.get(condition.f);
  const label = field?.label ?? condition.f;
  const op = operatorLabels[condition.o] ?? condition.o;
  if (field?.bare?.includes(condition.o)) {
    const name = label.replace(/^Had /, "");
    return { text: condition.o === "did_not" ? "No " + name.toLowerCase() : name[0].toUpperCase() + name.slice(1) };
  }
  let value = String(condition.v ?? "");
  if (field?.kind === "choice" && value) value = value[0].toUpperCase() + value.slice(1);
  if (field?.unit) value += " " + field.unit;
  if (condition.f === "event") return { text: (condition.o === "did_not" ? "No " : "") + value, mono: true };
  if (condition.f === "event_property") return { text: condition.k + " " + op + " " + value, mono: true };
  if (field?.kind === "number" && condition.o !== "eq") return { text: label + " " + op + " " + value };
  const plain = condition.o === "is" || condition.o === "eq" || condition.o === "contains";
  return { text: plain ? value : op + " " + value, mono: field?.mono };
}

export function describeQuery(group: Group, top = true): string {
  const text = group.c.map((node) => isGroup(node) ? describeQuery(node, false) : describeCondition(node)).join(group.m === "all" ? " AND " : " OR ");
  const wrapped = top && !group.not ? text : "(" + text + ")";
  return group.not ? "NOT " + wrapped : wrapped;
}

/** Returns a copy with the node at path changed; change returns null to remove it. An empty path is the root. */
export function updateAt(group: Group, path: number[], change: (node: QueryNode) => QueryNode | null): Group {
  if (!path.length) return change(group) as Group;
  const [head, ...rest] = path;
  return {
    ...group,
    c: group.c.flatMap((node, index) => {
      if (index !== head) return [node];
      const next = rest.length ? updateAt(node as Group, rest, change) : change(node);
      return next ? [next] : [];
    }),
  };
}

/** Drops empty groups; the server rejects them. */
export function prune(group: Group): Group | null {
  const c = group.c.flatMap((node): QueryNode[] => {
    if (!isGroup(node)) return [node];
    const kept = prune(node);
    return kept ? [kept] : [];
  });
  return c.length ? { ...group, c } : null;
}

/** The same value rules as the server, worded for the builder. */
export function conditionProblem(condition: Condition): string | null {
  const field = fieldById.get(condition.f);
  if (!field || !field.ops.includes(condition.o)) return "Pick a field and operator";
  if (field.bare?.includes(condition.o)) return null;
  if (field.key && !namePattern.test(condition.k ?? "")) return "Enter a property name";
  if (field.kind === "number") {
    const value = Number(condition.v);
    const ok = condition.v !== "" && Number.isInteger(value) && value >= (field.min ?? 0) && value <= (field.max ?? Infinity);
    return ok ? null : `Use a whole number from ${field.min ?? 0} to ${field.max}`;
  }
  const text = String(condition.v ?? "").trim();
  if (!text) return "Enter a value";
  if (new TextEncoder().encode(text).length > queryLimits.text) return `Use at most ${queryLimits.text} bytes`;
  if (field.id === "event" && !namePattern.test(text)) return "Use letters, numbers, _ . : or -";
  if (field.choices && !field.choices.includes(text) && field.id === "request_method") return "Pick a method";
  return null;
}

const flatKeys = ["url", "log", "event", "browser", "os", "min_seconds"] as const;

/** Turns the flat keys of the old More filters popover into conditions, so the builder can take them over. */
export function fromFlat(filters: SessionFilters): { group: Group | null; rest: SessionFilters } {
  const added: Condition[] = [];
  if (filters.url) added.push({ f: "url", o: "contains", v: filters.url });
  if (filters.log) added.push({ f: "console_text", o: "contains", v: filters.log });
  if (filters.event) added.push({ f: "event", o: "did", v: filters.event });
  if (filters.browser) added.push({ f: "browser", o: "is", v: filters.browser });
  if (filters.os) added.push({ f: "os", o: "is", v: filters.os });
  if (filters.min_seconds) added.push({ f: "length", o: "gt", v: Math.max(0, Number(filters.min_seconds) - 1) });
  const base = decodeQuery(filters.q);
  const rest: SessionFilters = { ...filters };
  for (const key of [...flatKeys, "q"] as const) delete rest[key];
  let group: Group | null = base;
  if (added.length) {
    group = !base ? { m: "all", c: added } : base.m === "all" && !base.not ? { ...base, c: [...base.c, ...added] } : { m: "all", c: [base, ...added] };
  }
  return { group, rest };
}
