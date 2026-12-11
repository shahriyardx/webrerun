import { Fragment, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";

import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { clock } from "@/lib/format";
import { cn } from "@/lib/utils";

export type Marker = { ts: number; label: string; color: string; Icon: LucideIcon; tab: string };
type Lane = { label: string; color: string; markers: Marker[] };
type Timeline = { start: number; length: number };

const markerGap = 9;
// Lanes, playhead, scrubber thumb and ruler all share this position, so they line up (the thumb is 16px wide).
const at = (fraction: number) => `calc(8px + (100% - 16px) * ${fraction})`;
const clamp = (fraction: number) => Math.min(1, Math.max(0, fraction));

function markerGroups(markers: Marker[], timeline: Timeline, width: number) {
  const groups: { position: number; markers: Marker[] }[] = [];
  for (const marker of markers) {
    const position = clamp((marker.ts - timeline.start) / timeline.length);
    const previous = groups.at(-1);
    if (previous && (position - previous.position) * width < markerGap) {
      previous.markers.push(marker);
    } else {
      groups.push({ position, markers: [marker] });
    }
  }
  return groups;
}

function markerTitle(marker: Marker, start: number) {
  return marker.label + " at " + clock(marker.ts - start);
}

/** Event lanes, playhead, scrubber and ruler, all on one time axis. */
export function ReplayTimeline({ lanes, timeline, time, selected, disabled, onSeek, onScrub }: {
  lanes: Lane[];
  timeline: Timeline;
  time: number;
  selected: number | null;
  disabled: boolean;
  onSeek: (marker: Marker) => void;
  onScrub: (offset: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);

  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 16) setWidth(element.clientWidth - 16);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const progress = clamp(time / timeline.length);
  const ticks = [0, 1, 2, 3, 4, 5].map((step) => step / 5);
  return (
    <div className="relative grid grid-cols-[112px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-5 pt-[26px] max-sm:grid-cols-[92px_minmax(0,1fr)] max-sm:gap-x-2 max-sm:px-3" role="group" aria-label="Timeline markers">
      {lanes.map(({ label, color, markers }, laneIndex) => (
        <Fragment key={label}>
          <span className="flex items-center gap-2 text-[13px] font-medium text-foreground/82 max-sm:gap-1.5 max-sm:text-xs" style={{ gridRow: laneIndex + 1, gridColumn: 1 }}>
            <span className="size-2 shrink-0 rounded-[3px]" style={{ background: color }} aria-hidden />
            {label}
            <em className="ml-auto font-mono text-[11.5px] text-muted-foreground not-italic">{markers.length}</em>
          </span>
          <div className="relative h-6 rounded-md bg-surface-box" style={{ gridRow: laneIndex + 1, gridColumn: 2 }} role="group" aria-label={label}>
            <div className="absolute inset-y-0 inset-x-[13px]" ref={laneIndex === 0 ? track : undefined}>
              {markerGroups(markers, timeline, width).map((group, index) => {
                const first = group.markers[0];
                const style = { left: at(group.position), "--c": first.color } as React.CSSProperties;
                const on = group.markers.some((marker) => marker.ts === selected) || undefined;
                if (group.markers.length === 1) {
                  const title = markerTitle(first, timeline.start);
                  return (
                    <button key={index} type="button" className="replay-marker replay-tip" style={style} data-on={on}
                      onClick={() => onSeek(first)} data-tip={title} aria-label={title}>
                    </button>
                  );
                }
                const when = clock(first.ts - timeline.start);
                const description = group.markers.length + " markers in " + label + " at " + when;
                return (
                  <Popover key={index}>
                    <PopoverTrigger className="replay-marker" style={style} data-on={on} data-count aria-label={description}>
                      {group.markers.length > 9 ? "9+" : group.markers.length}
                    </PopoverTrigger>
                    <PopoverContent side="top" align="center" sideOffset={10} collisionPadding={8} aria-label={description}
                      className="grid max-h-72 w-80 max-w-[calc(100vw-1rem)] gap-0.5 overflow-auto rounded-[14px] p-1.5">
                      <p className="px-2 pt-1 pb-0.5 text-[11.5px] font-medium text-muted-foreground">{group.markers.length} markers at {when}</p>
                      {group.markers.map((marker, markerIndex) => (
                        <PopoverClose key={markerIndex} asChild>
                          <button type="button" onClick={() => onSeek(marker)} aria-label={markerTitle(marker, timeline.start)}
                            className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2 rounded-[9px] px-2 py-[7px] text-left text-[13px] outline-none hover:bg-accent focus-visible:bg-accent">
                            <marker.Icon className="size-4" style={{ color: marker.color }} aria-hidden />
                            <span className="wrap-anywhere">{marker.label}</span>
                            <span className="font-mono text-xs text-muted-foreground">{clock(marker.ts - timeline.start)}</span>
                          </button>
                        </PopoverClose>
                      ))}
                    </PopoverContent>
                  </Popover>
                );
              })}
            </div>
          </div>
        </Fragment>
      ))}

      <div className="mx-[13px]" style={{ gridRow: lanes.length + 1, gridColumn: 2 }}>
        <input type="range" aria-label="Playback position" min={0} max={timeline.length} step={100} value={Math.min(time, timeline.length)}
          disabled={disabled} onChange={(event) => onScrub(Number(event.target.value))}
          className="replay-scrub" style={{ "--p": progress } as React.CSSProperties} />
      </div>

      <div className="pointer-events-none relative z-2 mx-[13px] self-stretch" style={{ gridRow: `1 / span ${lanes.length + 1}`, gridColumn: 2 }} aria-hidden>
        <i className="absolute top-0 bottom-[11px] w-0.5 -translate-x-px rounded-xs bg-primary/70" style={{ left: at(progress) }} />
        <b className="absolute -top-[21px] -translate-x-1/2 rounded-full bg-primary px-[7px] font-mono text-[11px] leading-4 font-medium text-primary-foreground"
          style={{ left: at(progress) }}>{clock(time)}</b>
      </div>

      <div className="relative -mt-0.5 mx-[13px] h-4 font-mono text-[11px] text-muted-foreground" style={{ gridRow: lanes.length + 2, gridColumn: 2 }} aria-hidden>
        {ticks.map((tick) => (
          <span key={tick} className={cn("absolute top-0 -translate-x-1/2", tick > 0 && tick < 1 && "max-sm:hidden")} style={{ left: at(tick) }}>{clock(tick * timeline.length)}</span>
        ))}
      </div>
    </div>
  );
}
