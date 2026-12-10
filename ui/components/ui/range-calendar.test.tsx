// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { RangeCalendar } from "./range-calendar";

afterEach(cleanup);

test("two clicks pick a range, in either order, and days after max cannot be picked", () => {
  const onChange = vi.fn();
  const { rerender } = render(<RangeCalendar from="" to="" max="2026-12-10" onChange={onChange} />);
  expect(screen.getByText("December 2026")).toBeTruthy();
  expect(screen.getByRole("button", { name: "2026-12-11" }).hasAttribute("disabled")).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "2026-12-08" }));
  expect(onChange).toHaveBeenLastCalledWith("2026-12-08", "2026-12-08");
  rerender(<RangeCalendar from="2026-12-08" to="2026-12-08" max="2026-12-10" onChange={onChange} />);

  // An end day before the start day swaps them.
  fireEvent.click(screen.getByRole("button", { name: "2026-12-03" }));
  expect(onChange).toHaveBeenLastCalledWith("2026-12-03", "2026-12-08");

  fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
  expect(screen.getByText("November 2026")).toBeTruthy();
});
