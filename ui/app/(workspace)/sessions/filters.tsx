import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Calendar, Check, ChevronDown, Search, SlidersHorizontal, X, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RangeCalendar } from "@/components/ui/range-calendar";
import { sessionQuery, type SessionFilters } from "@/lib/filters";
import { useZodForm } from "@/lib/form";
import { decodeQuery, encodeQuery, fromFlat } from "@/lib/query";
import { QueryBuilder } from "./query-builder";
import { QueryTags, softChip, softRemove } from "./query-tags";

type Key = keyof SessionFilters;

// The signals people filter by most, ticked in the Signals menu; the dot matches the list's badge colour.
const toggles: { key: Key; label: string; dot: string }[] = [
  { key: "errors", label: "Errors", dot: "bg-destructive" },
  { key: "failed", label: "Failed requests", dot: "bg-amber-400" },
  { key: "slow", label: "Slow pages", dot: "bg-violet-400" },
];
// Old flat filters still in some links and saved searches; the builder takes them over when it opens.
const flatChips: { key: Key; label: string; chip: string }[] = [
  { key: "url", label: "Page URL contains", chip: "Page" }, { key: "log", label: "Console text contains", chip: "Console" },
  { key: "event", label: "Custom event name", chip: "Event" }, { key: "browser", label: "Browser", chip: "Browser" },
  { key: "os", label: "Operating system", chip: "OS" }, { key: "min_seconds", label: "Minimum length", chip: "Length" },
];
const shown = (key: Key, value: string) => key === "min_seconds" ? "≥ " + value + " s" : value;

const enabled = (value?: string) => ["true", "1", "t"].includes(value?.toLowerCase() ?? "");
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches("input:not([type=checkbox]):not([type=radio]), textarea, select"));

// Dates are UTC days; the API treats `to` as the whole day and defaults to the last 7 days.
const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 10);
const shortDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const presets = [
  { label: "Last 24 hours", from: () => day(1), to: () => day(0) },
  { label: "Last 7 days", from: () => "", to: () => "" },
  { label: "Last 30 days", from: () => day(30), to: () => day(0) },
];

// Compact 32px controls from the approved mockup (13-session-filters, option C).
export const barButton = "h-8 gap-1.5 rounded-control px-2.5 text-[13px] [&_svg:not([class*='size-'])]:size-[17px]";
export const barMenu = "rounded-menu shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent),0_18px_40px_-12px_rgb(0_0_0/0.28)] dark:shadow-[0_0_0_1px_oklch(1_0_0/12%),0_18px_40px_-12px_rgb(0_0_0/0.75)]";
export const barMenuItem = "flex h-[30px] w-full cursor-pointer items-center gap-[9px] rounded-item px-2 text-left text-[13px] whitespace-nowrap outline-none hover:bg-accent focus-visible:bg-accent dark:hover:bg-[oklch(0.275_0_0)] dark:focus-visible:bg-[oklch(0.275_0_0)] [&_svg]:size-[17px] [&_svg]:shrink-0 [&_svg:not([class*='text-'])]:text-muted-foreground";
export const barMenuHeading = "px-2 pt-1.5 pb-1 text-[11.5px] font-medium text-muted-foreground";
const field = "flex h-8 cursor-text items-center gap-2 rounded-control bg-field px-2.5 text-muted-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent),inset_0_1px_2px_rgb(0_0_0/0.04)] transition-shadow focus-within:shadow-(--quiet-hover) [&_svg]:size-[17px] [&_svg]:shrink-0";
const bare = "w-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden";
const keyHint = "h-[18px] bg-surface-high px-1.5 font-normal text-muted-foreground shadow-[inset_0_-1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent)]";
// The user search; an empty box removes the filter. The input's maxLength keeps it within what the API takes.
const searchSchema = z.object({ user: z.string().trim().transform((user) => user || undefined) });

// One row (mockup 26, option B): date, search, Signals, More filters, saved searches. Turned-on
// filters show as removable tags on the line under it. Phones put search and the icon buttons first.
const chip = "max-sm:h-10 max-sm:shrink-0 max-sm:px-3";
const iconOnPhone = "max-sm:size-10 max-sm:px-0";
// Turned-on filters are soft chips, the same as the query's (mockup 28, option D).
const tag = softChip;
const tagRemove = softRemove;
const count = "grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-[5px] text-[11px] font-semibold text-primary-foreground tabular-nums";

function Signals({ filters, go }: { filters: SessionFilters; go: (next: SessionFilters) => void }) {
  const on = toggles.filter(({ key }) => enabled(filters[key])).length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={on ? "Signals, " + on + " on" : "Signals"}
          className={cn(barButton, iconOnPhone, on > 0 && "text-primary shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_55%,transparent)] [&_svg:not([class*='text-'])]:text-primary")}>
          <Zap /><span className="max-sm:sr-only">Signals</span>
          {on > 0 && <span aria-hidden className={cn(count, "max-sm:absolute max-sm:-top-1 max-sm:-right-1")}>{on}</span>}
          <ChevronDown className="-mr-[3px] -ml-0.5 max-sm:hidden" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className={cn(barMenu, "grid w-[230px] gap-0.5 p-1.5")}>
        <p className={barMenuHeading}>Show only sessions with</p>
        {toggles.map(({ key, label, dot }) => {
          const pressed = enabled(filters[key]);
          return (
            <button key={key} type="button" aria-pressed={pressed} className={barMenuItem}
              onClick={() => go({ ...filters, [key]: pressed ? undefined : "true" })}>
              <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded-[5px]", pressed ? "bg-primary text-primary-foreground" : "shadow-[inset_0_0_0_1.5px_var(--muted-foreground)]")}>
                {pressed && <Check className="size-3! text-primary-foreground" />}
              </span>
              <span aria-hidden className={cn("size-[7px] shrink-0 rounded-full", dot)} />{label}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

function DateRange({ filters, go }: { filters: SessionFilters; go: (next: SessionFilters) => void }) {
  const [from, setFrom] = useState(filters.from ?? "");
  const [to, setTo] = useState(filters.to ?? "");
  const preset = presets.find((p) => p.from() === (filters.from ?? "") && p.to() === (filters.to ?? ""));
  const label = preset?.label ?? shortDay.format(new Date(filters.from || day(7))) + " – " + shortDay.format(new Date(filters.to || day(0)));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={cn(barButton, chip)}>
          <Calendar /><span>{label}</span><ChevronDown className="-mr-[3px] -ml-0.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className={cn(barMenu, "grid w-[280px] gap-0.5 p-1.5")}>
        <p className={barMenuHeading}>Date range · UTC</p>
        {presets.map((p) => (
          <button key={p.label} type="button" className={barMenuItem} onClick={() => go({ ...filters, from: p.from(), to: p.to() })}>
            {p.label}{p === preset && <Check className="ml-auto text-primary" />}
          </button>
        ))}
        <div className="-mx-1.5 my-1.5 h-px bg-border" />
        <p className={barMenuHeading}>Custom range</p>
        <RangeCalendar from={from} to={to} max={day(0)} className="px-1" onChange={(start, end) => { setFrom(start); setTo(end); }} />
        <div className="flex items-center gap-2 px-2 pt-2 pb-0.5 text-[11.5px] text-muted-foreground">
          <span className="font-mono tabular-nums">{from && to ? (from === to ? from : from + " → " + to) : "Pick a start day"}</span>
          <Button type="button" size="sm" className="ml-auto h-7 px-2.5 text-[13px]" disabled={!from || !to} onClick={() => go({ ...filters, from, to })}>Apply</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function Filters({ filters, children }: { filters: SessionFilters; children?: ReactNode }) {
  const navigate = useNavigate();
  const form = useZodForm(searchSchema, { user: filters.user ?? "" });
  const { ref: registerUser, ...user } = form.register("user");
  const userField = useRef<HTMLInputElement>(null);
  const go = (next: SessionFilters) => navigate("/sessions?" + sessionQuery(next));
  const applied = flatChips.filter(({ key }) => filters[key]);
  const signals = toggles.filter(({ key }) => enabled(filters[key]));
  const [building, setBuilding] = useState(false);
  const query = decodeQuery(filters.q);

  useEffect(() => {
    const slash = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      event.preventDefault();
      userField.current?.focus();
    };
    document.addEventListener("keydown", slash);
    return () => document.removeEventListener("keydown", slash);
  }, []);

  // The user search replaces its key; the other filters stay as they are.
  function submit(event: FormEvent<HTMLFormElement>) {
    // React bubbles submits from portaled child forms (the saved-search popup) through this form; let those run.
    if (event.target !== event.currentTarget) return;
    void form.handleSubmit(({ user }) => go({ ...filters, user }))(event);
  }

  return (
    <>
    <form aria-label="Search sessions" onSubmit={submit} noValidate
      className="relative z-10 mb-3 flex animate-in flex-wrap items-center gap-1.5 duration-500 fade-in-0 slide-in-from-bottom-[6px] max-sm:gap-2">
      <DateRange filters={filters} go={go} />
      <label className={cn(field, "w-[300px] min-w-[180px] max-sm:-order-3 max-sm:h-10 max-sm:w-auto max-sm:flex-1")}>
        <Search aria-hidden />
        <input type="search" aria-label="User" placeholder="Search users" maxLength={512} className={bare}
          {...user} ref={(input) => { registerUser(input); userField.current = input; }} />
        <Kbd className={cn(keyHint, "max-sm:hidden")}>/</Kbd>
      </label>
      <span className="relative inline-flex sm:ml-auto max-sm:-order-2"><Signals filters={filters} go={go} /></span>
      <Button type="button" variant="outline" size="sm" aria-label="More filters" className={cn(barButton, "max-lg:size-8 max-lg:px-0", iconOnPhone, "max-sm:-order-2")}
        aria-expanded={building} onClick={() => setBuilding(!building)}>
        <SlidersHorizontal /><span className="max-lg:sr-only">More filters</span>
      </Button>
      <span className="contents max-sm:-order-1 max-sm:inline-flex">{children}</span>
      {(signals.length > 0 || query || applied.length > 0) && (
        <div role="group" aria-label="Applied filters" className="flex basis-full flex-wrap items-center gap-1.5 max-sm:order-1">
          {signals.map(({ key, label, dot }) => (
            <span key={key} className={tag}>
              <span aria-hidden className={cn("size-[7px] rounded-full", dot)} />{label}
              <Link to={"/sessions?" + sessionQuery({ ...filters, [key]: undefined })} aria-label={"Remove " + label} className={tagRemove}>
                <X className="size-[14px]" aria-hidden />
              </Link>
            </span>
          ))}
          {query && <QueryTags query={query} filters={filters} onEdit={() => setBuilding(true)} />}
          {applied.map(({ key, label, chip }) => {
            const value = filters[key]!;
            return (
              <span key={key} title={value} className={tag}>
                <span className="text-muted-foreground">{chip}</span>
                <span className={cn("truncate", (key === "url" || key === "event") && "font-mono text-xs font-medium")}>{shown(key, value)}</span>
                <Link to={"/sessions?" + sessionQuery({ ...filters, [key]: undefined })} aria-label={"Remove " + label} className={tagRemove}>
                  <X className="size-[14px]" aria-hidden />
                </Link>
              </span>
            );
          })}
        </div>
      )}
    </form>
    {building && (() => {
      const { group, rest } = fromFlat(filters);
      return <QueryBuilder initial={group} onCancel={() => setBuilding(false)}
        onApply={(next) => { setBuilding(false); go({ ...rest, q: next ? encodeQuery(next) : undefined }); }} />;
    })()}
    </>
  );
}
