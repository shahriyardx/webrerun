// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { PlayerControls } from "./player-controls";

afterEach(cleanup);

test("the phone speed button cycles 1× → 2× → 4× → 8× → 1×", () => {
  const onSpeed = vi.fn();
  const controls = (speed: number) => <PlayerControls time={0} length={1000} playing={false} speed={speed} skipInactive disabled={false}
    onToggle={() => {}} onSeek={() => {}} onSpeed={onSpeed} onSkipInactive={() => {}} onFullscreen={() => {}} />;
  const { rerender } = render(controls(1));
  for (const [speed, next] of [[1, 2], [2, 4], [4, 8], [8, 1]]) {
    rerender(controls(speed));
    fireEvent.click(screen.getByRole("button", { name: `Playback speed ${speed}×, change to ${next}×` }));
    expect(onSpeed).toHaveBeenLastCalledWith(next);
  }
  // The desktop segmented choice stays a separate radio group.
  expect(screen.getAllByRole("radio")).toHaveLength(4);
  expect(screen.getAllByRole("button", { name: /Playback speed/ })).toHaveLength(1);
});
