// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("./http", async (load) => ({ ...await load<typeof import("./http")>(), api }));

import { ApiError } from "./http";
import { refresh, useApi } from "./use-api";

afterEach(() => { cleanup(); api.mockReset(); });

function Show({ path }: { path: string | null }) {
  const { data, error, loading } = useApi<string>(path);
  return <p>{loading ? "loading" : error ? "error: " + error.message : String(data)}</p>;
}

test("loads, keeps the data while refresh() refetches, and follows the path", async () => {
  let n = 0;
  api.mockImplementation(async (path: string) => path + " #" + ++n);
  const { rerender } = render(<Show path="/api/a" />);
  expect(screen.getByText("loading")).toBeTruthy();
  await screen.findByText("/api/a #1");

  act(() => refresh());
  expect(screen.getByText("/api/a #1")).toBeTruthy();
  await screen.findByText("/api/a #2");

  rerender(<Show path="/api/b" />);
  expect(screen.getByText("loading")).toBeTruthy();
  await screen.findByText("/api/b #3");
});

test("an API error is returned, and a null path loads nothing", async () => {
  api.mockRejectedValue(new ApiError(500, "boom"));
  const { rerender } = render(<Show path="/api/a" />);
  await screen.findByText("error: boom");
  rerender(<Show path={null} />);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
});
