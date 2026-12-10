"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "cn";

// Days are UTC dates written as YYYY-MM-DD, the format the sessions API takes.
const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (value: string) => new Date(value + "T00:00:00Z");
const monthName = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const weekdays = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** A one-month calendar: the first click picks the start day, the second the end day. */
export function RangeCalendar({ from, to, max, onChange, className }: {
  from: string;
  to: string;
  /** Last day that can be picked, such as today. */
  max?: string;
  onChange: (from: string, to: string) => void;
  className?: string;
}) {
  const anchor = utc(to || from || max || iso(new Date()));
  const [month, setMonth] = useState(() => new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1)));
  // True after the start day is picked and before the end day is.
  const [picking, setPicking] = useState(false);

  const first = (month.getUTCDay() + 6) % 7; // Monday first
  const days = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) =>
    iso(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), i + 1))))];
  const shift = (step: number) => setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + step, 1)));

  function pick(day: string) {
    if (!picking || !from) {
      onChange(day, day);
      setPicking(true);
      return;
    }
    if (day < from) onChange(day, from);
    else onChange(from, day);
    setPicking(false);
  }

  return (
    <div className={cn("grid gap-1", className)}>
      <div className="flex items-center justify-between px-0.5">
        <button type="button" onClick={() => shift(-1)} aria-label="Previous month"
          className="grid size-7 place-items-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-foreground">
          <ChevronLeft className="size-4" />
        </button>
        <span className="text-[13px] font-medium" aria-live="polite">{monthName.format(month)}</span>
        <button type="button" onClick={() => shift(1)} aria-label="Next month" disabled={!!max && iso(month) >= max.slice(0, 8) + "01"}
          className="grid size-7 place-items-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 disabled:hover:bg-transparent">
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-muted-foreground" aria-hidden>
        {weekdays.map((day) => <span key={day} className="py-1">{day}</span>)}
      </div>
      <div role="grid" aria-label={monthName.format(month)} className="grid grid-cols-7 gap-y-0.5">
        {cells.map((day, index) => {
          if (!day) return <span key={"blank" + index} />;
          const inRange = from && to && day >= from && day <= to;
          const edge = day === from || day === to;
          const disabled = !!max && day > max;
          return (
            <button key={day} type="button" disabled={disabled} onClick={() => pick(day)} aria-pressed={!!edge}
              aria-label={day} title={day}
              className={cn("h-8 font-mono text-[12.5px] tabular-nums transition-colors disabled:opacity-30",
                inRange && !edge && "bg-primary/12 text-foreground",
                day === from && "rounded-l-[8px]", day === to && "rounded-r-[8px]",
                edge ? "bg-primary font-semibold text-primary-foreground" : "rounded-[8px] hover:bg-accent",
                inRange && !edge && "rounded-none")}>
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
