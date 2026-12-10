"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { integer, percent, type FunnelStep } from "./metrics";
import { CardHead, PlayDot } from "./parts";

const th = "border-b border-foreground/9 px-3.5 py-3 text-left text-[12.5px] font-medium whitespace-nowrap text-muted-foreground";
const td = "border-b border-foreground/6 px-3.5 py-3 whitespace-nowrap";
const chip = "inline-flex h-7 items-center gap-1.5 rounded-full bg-(--quiet-bg) pr-2.5 pl-1.5 font-mono text-xs shadow-(--quiet-ring) transition hover:text-primary hover:shadow-(--quiet-hover)";

/** Per-step drop-off with the latest sessions that left there (the API returns up to 30 per step). */
export function DropoffTable({ steps, worst, project }: { steps: FunnelStep[]; worst: number; project: string }) {
  const [open, setOpen] = useState(worst);
  const [all, setAll] = useState(false);
  return (
    <div className="overflow-hidden rounded-2xl bg-surface shadow-(--hairline)">
      <CardHead title="Drop-off by step" sub="Open a step to watch recordings of people who left there" />
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={cn(th, "w-[52px]")}><span className="sr-only">Step</span></th>
              <th className={th}>Left after</th>
              <th className={cn(th, "text-right")}>Reached</th>
              <th className={cn(th, "text-right")}>Continued</th>
              <th className={cn(th, "text-right")}>Dropped</th>
              <th className={cn(th, "text-right")}>Drop rate</th>
              <th className={cn(th, "text-right")}>Replays</th>
            </tr>
          </thead>
          <tbody>
            {steps.slice(0, -1).map((step, i) => {
              const bad = i === worst, isOpen = i === open && step.replays.length > 0;
              const shown = all ? step.replays : step.replays.slice(0, 8);
              return (
                <Fragment key={i}>
                  <tr className={cn("transition-colors hover:bg-surface-box", isOpen && "bg-surface-box")}>
                    <td className={cn(td, isOpen && "border-b-0")}>
                      <span className={cn("inline-grid size-6 place-items-center rounded-full bg-surface-high text-xs font-semibold", bad && "bg-destructive/10 text-destructive")}>{i + 1}</span>
                    </td>
                    <td className={cn(td, isOpen && "border-b-0", "font-mono text-[12.5px]")}>{step.path}</td>
                    <td className={cn(td, isOpen && "border-b-0", "text-right tabular-nums")}>{integer.format(step.reached)}</td>
                    <td className={cn(td, isOpen && "border-b-0", "text-right tabular-nums")}>{integer.format(step.reached - step.dropped)}</td>
                    <td className={cn(td, isOpen && "border-b-0", "text-right tabular-nums")}>{integer.format(step.dropped)}</td>
                    <td className={cn(td, isOpen && "border-b-0")}>
                      <div className="flex items-center justify-end gap-2.5">
                        <span aria-hidden className="h-1.5 w-[90px] overflow-hidden rounded-full bg-surface-high">
                          <i className={cn("block h-full rounded-full bg-foreground/30", bad && "bg-destructive")} style={{ width: percent(step.dropped, step.reached) + "%" }} />
                        </span>
                        <b className={cn("w-12 text-right font-semibold tabular-nums", bad && "text-destructive")}>{percent(step.dropped, step.reached)}%</b>
                      </div>
                    </td>
                    <td className={cn(td, isOpen && "border-b-0", "text-right")}>
                      {step.replays.length ? (
                        <Button type="button" size="sm" variant={isOpen ? "tonal" : "ghost"} aria-expanded={isOpen}
                          aria-label={`${step.replays.length} drop-off replays after ${step.path}`}
                          onClick={() => { setOpen(isOpen ? -1 : i); setAll(false); }}>
                          {isOpen ? <ChevronUp /> : <ChevronDown />}{step.replays.length}
                        </Button>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={7} className="border-b border-foreground/6 p-0">
                        <div className="flex flex-wrap items-center gap-1.5 bg-surface-box pr-3.5 pb-3.5 pl-[52px]">
                          <span className="mr-1 text-[12.5px] text-muted-foreground">Latest sessions that left after <span className="font-mono">{step.path}</span>:</span>
                          {shown.map((sid) => (
                            <Link key={sid} href={`/sessions/${project}/${sid}`} className={chip} title={`Replay session ${sid}`}>
                              <PlayDot />{sid.slice(-8)}
                            </Link>
                          ))}
                          {shown.length < step.replays.length && (
                            <button type="button" onClick={() => setAll(true)} className={cn(chip, "pl-2.5 font-sans font-semibold text-primary")}>
                              +{step.replays.length - shown.length} more
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
