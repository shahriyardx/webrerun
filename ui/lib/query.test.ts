import { expect, test } from "vitest";

import {
  conditionCount, conditionProblem, decodeQuery, depth, describeQuery, encodeQuery, fields, fromFlat, prune, updateAt,
  type Group,
} from "./query";

const tree: Group = { m: "all", c: [
  { f: "url", o: "starts_with", v: "/checkout" },
  { m: "any", c: [{ f: "console_error", o: "contains", v: "orderId" }, { f: "request_status", o: "gte", v: 500 }] },
  { f: "browser", o: "is_not", v: "Safari" },
  { m: "all", not: true, c: [{ f: "has_failed", o: "did" }] },
] };

test("field list matches internal/api/query.go", () => {
  const pinned: Record<string, string[]> = {
    browser: ["is", "is_not"], clicked_element: ["contains", "not_contains", "is"], console_error: ["contains", "not_contains"], console_text: ["contains", "not_contains"],
    dead_click: ["did", "did_not", "on_page"], device: ["is", "is_not"], email: ["is", "is_not", "contains", "ends_with"],
    error_count: ["gt", "lt"], event: ["did", "did_not"], event_property: ["is", "contains"],
    has_errors: ["did", "did_not"], has_failed: ["did", "did_not"], length: ["gt", "lt"], os: ["is", "is_not"],
    pages: ["gt", "lt"], rage_click: ["did", "did_not", "on_page"], request_method: ["is"],
    request_status: ["eq", "gte", "lt"], request_url: ["contains", "not_contains"], slow_page: ["did", "did_not"],
    url: ["contains", "not_contains", "is", "starts_with"],
    user: ["is", "is_not", "contains", "not_contains", "starts_with", "ends_with"],
  };
  expect(Object.fromEntries(fields.map((f) => [f.id, f.ops]))).toEqual(pinned);
});

test("encode and decode round trip; bad input decodes to null", () => {
  expect(decodeQuery(encodeQuery(tree))).toEqual(tree);
  expect(decodeQuery("{\"m\":")).toBeNull();
  expect(decodeQuery("{\"m\":\"some\",\"c\":[]}")).toBeNull();
  expect(decodeQuery(undefined)).toBeNull();
});

test("counts, depth and summary", () => {
  expect(conditionCount(tree)).toBe(5);
  expect(depth(tree)).toBe(2);
  expect(describeQuery(tree)).toBe(
    "Visited URL starts with /checkout AND (Console error message contains orderId OR Request status at least 500) " +
    "AND Browser is not Safari AND NOT (Had failed requests)");
});

test("updateAt edits, replaces and removes nodes by path", () => {
  const changed = updateAt(tree, [1, 0], () => ({ f: "console_text", o: "contains", v: "x" }));
  expect((changed.c[1] as Group).c[0]).toEqual({ f: "console_text", o: "contains", v: "x" });
  const removed = updateAt(tree, [3], () => null);
  expect(removed.c).toHaveLength(3);
  expect(tree.c).toHaveLength(4);
});

test("prune drops empty groups and returns null for an empty root", () => {
  expect(prune({ m: "all", c: [{ m: "any", c: [] }, { f: "has_errors", o: "did" }] })).toEqual({ m: "all", c: [{ f: "has_errors", o: "did" }] });
  expect(prune({ m: "all", c: [{ m: "any", c: [] }] })).toBeNull();
});

test("conditionProblem checks values like the server", () => {
  expect(conditionProblem({ f: "user", o: "is", v: " " })).toBe("Enter a value");
  expect(conditionProblem({ f: "request_status", o: "eq", v: 99 })).toBe("Use a whole number from 100 to 599");
  expect(conditionProblem({ f: "request_status", o: "eq", v: 404 })).toBeNull();
  expect(conditionProblem({ f: "event", o: "did", v: "has space" })).toBe("Use letters, numbers, _ . : or -");
  expect(conditionProblem({ f: "event_property", o: "is", v: "pro" })).toBe("Enter a property name");
  expect(conditionProblem({ f: "has_errors", o: "did" })).toBeNull();
});

test("fromFlat turns the old flat keys into conditions and keeps the rest", () => {
  const { group, rest } = fromFlat({ project: "aabbccddeeff", errors: "true", url: "/checkout", min_seconds: "30", browser: "Chrome" });
  expect(group).toEqual({ m: "all", c: [
    { f: "url", o: "contains", v: "/checkout" }, { f: "browser", o: "is", v: "Chrome" }, { f: "length", o: "gt", v: 29 },
  ] });
  expect(rest).toEqual({ project: "aabbccddeeff", errors: "true" });
  const any: Group = { m: "any", c: [{ f: "has_errors", o: "did" }] };
  expect(fromFlat({ q: encodeQuery(any), log: "boom" }).group).toEqual({ m: "all", c: [any, { f: "console_text", o: "contains", v: "boom" }] });
  expect(fromFlat({ project: "aabbccddeeff" }).group).toBeNull();
});

test("decodeQuery rejects malformed trees instead of crashing later", () => {
  for (const raw of [
    '{"m":"all","c":[null]}', '{"m":"all","c":[1]}', '{"m":"all","c":[{"m":"any"}]}',
    '{"m":"all","c":[{"f":"secret","o":"is","v":"a"}]}', '{"m":"all","c":[{"f":"user","o":"nope","v":"a"}]}',
    '{"m":"all","c":[]}', '{"m":"all","c":[{"f":"user","o":"is","v":{"x":1}}]}',
  ]) expect(decodeQuery(raw), raw).toBeNull();
  expect(decodeQuery('{"m":"all","c":[{"f":"has_errors","o":"did"}]}')).not.toBeNull();
});
