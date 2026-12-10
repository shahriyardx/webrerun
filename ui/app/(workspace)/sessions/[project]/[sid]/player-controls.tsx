"use client";

import { Maximize, Pause, Play, RotateCcw, RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { clock } from "@/lib/format";

const SPEEDS = [1, 2, 4, 8];
const ghost = "replay-tip relative text-foreground/72 hover:text-foreground";

/** Our own control bar for rrweb-player (its built-in one is always white). */
export function PlayerControls({ time, length, playing, speed, skipInactive, disabled, onToggle, onSeek, onSpeed, onSkipInactive, onFullscreen }: {
  time: number;
  length: number;
  playing: boolean;
  speed: number;
  skipInactive: boolean;
  disabled: boolean;
  onToggle: () => void;
  onSeek: (time: number) => void;
  onSpeed: (speed: number) => void;
  onSkipInactive: () => void;
  onFullscreen: () => void;
}) {
  return (
    <div className="mt-auto flex flex-wrap items-center gap-1 px-5 pt-3 pb-4">
      <Button size="icon" className="mr-1.5 size-11" onClick={onToggle} disabled={disabled} aria-label={playing ? "Pause" : "Play"}>
        {playing ? <Pause className="size-6 fill-current" /> : <Play className="ml-0.5 size-6 fill-current" />}
      </Button>
      <Button variant="ghost" size="icon" className={ghost} data-tip="Back 10 s" aria-label="Back 10 seconds" disabled={disabled}
        onClick={() => onSeek(Math.max(0, time - 10_000))}><RotateCcw className="size-5" /></Button>
      <Button variant="ghost" size="icon" className={ghost} data-tip="Forward 10 s" aria-label="Forward 10 seconds" disabled={disabled}
        onClick={() => onSeek(Math.min(length, time + 10_000))}><RotateCw className="size-5" /></Button>
      <span className="ml-2.5 font-mono text-sm font-medium tabular-nums">
        {clock(time)}<span className="font-normal text-muted-foreground"> / {clock(length)}</span>
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-3.5">
        <label className="inline-flex cursor-pointer items-center gap-[9px] text-[13.5px] font-medium text-foreground/75">
          <Switch checked={skipInactive} onCheckedChange={onSkipInactive} disabled={disabled} />
          Skip idle
        </label>
        <div className="tabs-pill h-[34px]! p-[3px]!" role="radiogroup" aria-label="Playback speed">
          {SPEEDS.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={speed === value} data-active={speed === value || undefined}
              disabled={disabled} onClick={() => onSpeed(value)} className="tabs-pill-item px-[11px]! font-mono text-[12.5px]!">{value}×</button>
          ))}
        </div>
        <Button variant="ghost" size="icon" className={ghost} data-tip="Full screen" aria-label="Full screen" disabled={disabled}
          onClick={onFullscreen}><Maximize className="size-5" /></Button>
      </div>
    </div>
  );
}
