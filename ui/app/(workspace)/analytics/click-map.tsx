"use client";

import { useEffect, useRef, useState } from "react";
import { Flame, Grid3x3, Info, Lock } from "lucide-react";

import { cn } from "@/lib/utils";
import { COLS, ROWS, heatColor, integer, type ClickMap, type Spot } from "./metrics";
import { CardHead } from "./parts";

const RAMP = "linear-gradient(to right, rgb(59 130 246 / .5), #22c55e, #facc15, #f97316, #ef4444)";
const FRAME_GRID = "linear-gradient(to right, color-mix(in srgb, var(--foreground) 5%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--foreground) 5%, transparent) 1px, transparent 1px)";

/** Heat (blurred canvas) or Grid (raw cell counts) over a blank viewport frame: no page snapshot is recorded. */
export function ClickMapView({ data, path, host, spots }: { data: ClickMap; path: string; host: string; spots: Spot[] }) {
  const [mode, setMode] = useState<"heat" | "grid">("heat");
  const canvas = useRef<HTMLCanvasElement>(null);
  const flat = data.grid.flat();
  const max = Math.max(1, ...flat);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const { width, height } = context.canvas;
    const cw = width / COLS, ch = height / ROWS;
    context.clearRect(0, 0, width, height);
    data.grid.forEach((row, r) => row.forEach((v, c) => {
      if (!v) return;
      const x = (c + 0.5) * cw, y = (r + 0.5) * ch, radius = cw * 1.5;
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, `rgba(0,0,0,${0.25 + (0.75 * v) / max})`);
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = gradient;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }));
    // Colour the accumulated intensity with the heat ramp.
    const image = context.getImageData(0, 0, width, height), px = image.data;
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3] / 255;
      if (!a) continue;
      const [R, G, B] = heatColor(Math.min(1, a * 1.1));
      px[i] = R; px[i + 1] = G; px[i + 2] = B; px[i + 3] = Math.round(Math.min(0.82, a * 1.15) * 255);
    }
    context.putImageData(image, 0, 0);
  }, [data.grid, max]);

  return (
    <div className="overflow-hidden rounded-2xl bg-surface shadow-(--hairline)">
      <CardHead title={<>Clicks on <span className="font-mono font-semibold">{path}</span></>}
        sub={<><b className="font-semibold text-foreground">{integer.format(data.clicks)}</b> clicks from {data.sessions} readable recordings in a sample of {data.sample} recent sessions</>}>
        <div className="tabs-pill" role="group" aria-label="Click map style">
          {([["heat", "Heat", Flame], ["grid", "Grid", Grid3x3]] as const).map(([value, label, Icon]) => (
            <button key={value} type="button" className="tabs-pill-item" aria-pressed={mode === value}
              data-active={mode === value ? "" : undefined} onClick={() => setMode(value)}>
              <Icon className="size-4" /><span>{label}</span>
            </button>
          ))}
        </div>
      </CardHead>
      <div className="mx-[22px] mt-4 overflow-hidden rounded-[14px] bg-surface shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent),0_12px_32px_-16px_rgb(0_0_0/0.3)]">
        <div className="flex h-9 items-center gap-2.5 border-b border-foreground/8 bg-surface-high px-3">
          <div aria-hidden className="flex gap-1.5">{[0, 1, 2].map((i) => <i key={i} className="size-2.5 rounded-full bg-foreground/16" />)}</div>
          <div className="mx-auto flex h-6 max-w-[420px] min-w-0 flex-1 items-center gap-1.5 rounded-full bg-surface px-2.5 font-mono text-xs text-muted-foreground">
            <Lock className="size-3.5 shrink-0" /><span className="truncate">{host}<b className="font-medium text-foreground">{path}</b></span>
          </div>
        </div>
        <div role="img" aria-label={"Click density across the viewport for " + path}
          className="relative aspect-[5/3]" style={{ backgroundImage: FRAME_GRID, backgroundSize: `${100 / COLS}% ${100 / ROWS}%` }}>
          <canvas ref={canvas} width={1000} height={600} className={cn("absolute inset-0 size-full transition-opacity", mode === "grid" && "opacity-0")} />
          <div className={cn("absolute inset-0 grid gap-px transition-opacity", mode === "heat" && "opacity-0")}
            style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)`, gridTemplateRows: `repeat(${ROWS}, 1fr)` }}>
            {flat.map((v, i) => {
              const [R, G, B] = heatColor(v / max);
              return v ? (
                <span key={i} title={v + (v === 1 ? " click" : " clicks")} style={{ background: `rgb(${R} ${G} ${B} / ${0.55 + (0.4 * v) / max})` }}
                  className="grid place-items-center rounded-[3px] font-mono text-[10px] font-semibold text-white">{v}</span>
              ) : <span key={i} />;
            })}
          </div>
          {mode === "heat" && spots.map((spot, i) => (
            <span key={i} style={{ left: spot.x + "%", top: spot.y + "%" }}
              className="absolute -mt-[11px] -ml-[11px] grid size-[22px] place-items-center rounded-full bg-white text-[11px] font-bold text-[#111] shadow-[0_0_0_2px_rgb(0_0_0/0.55),0_2px_6px_rgb(0_0_0/0.35)]">{i + 1}</span>
          ))}
          <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-full bg-surface/85 px-2.5 py-1 text-[11px] font-medium text-muted-foreground shadow-(--hairline)">
            Viewport outline · page snapshot not recorded
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 px-[22px] pt-3.5 pb-[18px] text-[12.5px] text-muted-foreground">
        <span>Fewer</span><span aria-hidden className="h-2 w-40 rounded-full" style={{ background: RAMP }} /><span>More clicks</span>
        <span className="ml-auto inline-flex items-center gap-1.5"><Info className="size-4" />Positions are relative to each visitor’s viewport, in a {COLS} × {ROWS} grid</span>
      </div>
    </div>
  );
}
