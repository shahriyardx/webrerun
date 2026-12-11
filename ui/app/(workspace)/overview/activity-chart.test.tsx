// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ActivityChart } from "./activity-chart";

const from = Date.UTC(2026, 11, 1);
const hourly = Array.from({ length: 24 }, (_, index) => ({ hour: from + index * 3_600_000, sessions: index % 3, error_sessions: 0 }));

afterEach(cleanup);

describe("ActivityChart", () => {
  it("titles daily and hourly views", () => {
    render(<ActivityChart data={hourly} daily />);
    expect(screen.getByRole("heading", { name: "Sessions per day" })).toBeTruthy();
    cleanup();
    render(<ActivityChart data={hourly} daily={false} />);
    expect(screen.getByRole("heading", { name: "Sessions per hour" })).toBeTruthy();
  });

  it("explains an empty period instead of drawing bars", () => {
    render(<ActivityChart data={hourly.map((hour) => ({ ...hour, sessions: 0 }))} daily />);
    expect(screen.getByText("No sessions started in this period.")).toBeTruthy();
  });
});
