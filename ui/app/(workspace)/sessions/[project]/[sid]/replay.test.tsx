// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock("rrweb-player", () => ({
  default: class Player {
    goto = goto;
    $set() {}
    $destroy() {}
    getMetaData() { return { startTime: 1000, totalTime: 3000 }; }
  },
}));

import { ReplayWorkspace } from "./replay";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  goto.mockClear();
});

test("a console row seeks the player and displays recorded HTML as text", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([
    { timestamp: 1000, type: 2, data: {} }, { timestamp: 4000, type: 3, data: {} },
  ]));
  const text = '<img src=x onerror="alert(1)">';
  const { container } = render(<ReplayWorkspace
    url="/replay/example/session"
    startedAt={1000}
    duration={3000}
    initialTime={0}
    logs={[{ ts: 2200, level: "error", message: text }]}
    network={[]}
    pages={[]}
  />);
  await waitFor(() => expect(goto).toHaveBeenCalledWith(0, false));
  const log = screen.getByRole("button", { name: /img src=x/ });
  expect(log.textContent).toContain(text);
  expect(container.querySelector("img")).toBeNull();
  fireEvent.click(log);
  expect(goto).toHaveBeenLastCalledWith(1200, false);
});
