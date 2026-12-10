// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Group } from "@/lib/query";
import { QueryBuilder } from "./query-builder";

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const conditions = () => screen.getAllByRole("group", { name: "Condition" });

test("builds an AND query with a nested OR group and applies it", () => {
  const onApply = vi.fn();
  render(<QueryBuilder initial={null} onApply={onApply} onCancel={() => {}} />);
  expect(conditions()).toHaveLength(1);
  fireEvent.change(within(conditions()[0]).getByLabelText("Value"), { target: { value: "/checkout" } });

  fireEvent.click(screen.getByRole("button", { name: "Add group" }));
  const group = screen.getByRole("group", { name: "Condition group" });
  fireEvent.click(within(group).getByRole("button", { name: "Any" }));
  fireEvent.click(within(group).getByRole("button", { name: "Visited URL" }));
  fireEvent.click(screen.getByRole("option", { name: "Had console errors" }));
  fireEvent.click(within(group).getByRole("button", { name: "Add condition" }));
  const second = within(group).getAllByRole("group", { name: "Condition" })[1];
  fireEvent.click(within(second).getByRole("button", { name: "Visited URL" }));
  fireEvent.click(screen.getByRole("option", { name: "Request status" }));
  fireEvent.change(within(second).getByLabelText("Value"), { target: { value: "404" } });

  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).toHaveBeenCalledWith({ m: "all", c: [
    { f: "url", o: "contains", v: "/checkout" },
    { m: "any", c: [{ f: "has_errors", o: "did" }, { f: "request_status", o: "eq", v: 404 }] },
  ] } satisfies Group);
});

test("Apply is refused while a value is missing, and removing everything clears the query", () => {
  const onApply = vi.fn();
  render(<QueryBuilder initial={{ m: "all", c: [{ f: "user", o: "is", v: "" }] }} onApply={onApply} onCancel={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).not.toHaveBeenCalled();
  expect(screen.getByText("Enter a value")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove condition" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).toHaveBeenCalledWith(null);
});

test("Add group hides at the depth limit and Add condition stops at 20", () => {
  const deep: Group = { m: "all", c: [{ m: "any", c: [{ m: "all", c: [{ f: "has_errors", o: "did" }] }] }] };
  const { unmount } = render(<QueryBuilder initial={deep} onApply={() => {}} onCancel={() => {}} />);
  const groups = screen.getAllByRole("group", { name: "Condition group" });
  expect(within(groups[1]).queryByRole("button", { name: "Add group" })).toBeNull();
  unmount();
  const full: Group = { m: "all", c: Array.from({ length: 20 }, () => ({ f: "has_errors", o: "did" })) };
  render(<QueryBuilder initial={full} onApply={() => {}} onCancel={() => {}} />);
  expect((screen.getAllByRole("button", { name: "Add condition" })[0] as HTMLButtonElement).disabled).toBe(true);
});

test("the field picker filters by search text", () => {
  render(<QueryBuilder initial={null} onApply={() => {}} onCancel={() => {}} />);
  fireEvent.click(within(conditions()[0]).getByRole("button", { name: "Visited URL" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search fields" }), { target: { value: "status" } });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Request status"]);
});
