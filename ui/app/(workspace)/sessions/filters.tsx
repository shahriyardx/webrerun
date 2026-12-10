"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import {
  AppWindow, Calendar, Check, ChevronDown, CircleAlert, CloudOff, FileText, Gauge, Globe, Monitor, MonitorSmartphone,
  MousePointerClick, Plus, Pointer, Search, Store, Terminal, Timer, X, Zap, type LucideIcon,
} from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { floatingSurface, menuItem } from "@/components/ui/menu-styles";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { sessionQuery, type SessionFilters } from "@/lib/filters";
import type { Project } from "@/lib/models";

type FilterKey = keyof SessionFilters;
type Option = {
  key: FilterKey; label: string; hint: string; icon: LucideIcon; tone: TileTone;
  op?: string; mono?: boolean; placeholder?: string; suffix?: string;
};

// Options without a placeholder are on/off checks; the rest take a typed value.
const categories: { id: string; label: string; heading: string; icon: LucideIcon; options: Option[] }[] = [
  {
    id: "activity", label: "Activity", heading: "Session activity", icon: Zap, options: [
      { key: "errors", label: "Has console errors", hint: "console.error or an uncaught exception", icon: CircleAlert, tone: "red" },
      { key: "failed", label: "Has failed requests", hint: "A fetch or XHR that failed or returned an error", icon: CloudOff, tone: "amber" },
      { key: "rage_clicks", label: "Rage clicks", hint: "Repeated clicks on the same spot", icon: MousePointerClick, tone: "pink" },
      { key: "dead_clicks", label: "Dead clicks", hint: "Clicks that changed nothing on the page", icon: Pointer, tone: "violet" },
      { key: "slow", label: "Slow sessions", hint: "LCP > 4 s · INP > 500 ms · CLS > 0.25", icon: Gauge, tone: "sky", mono: true },
    ],
  },
  {
    id: "content", label: "Page & content", heading: "Page and content", icon: FileText, options: [
      { key: "url", label: "Visited URL", hint: "Any page in the session", icon: AppWindow, tone: "primary", op: "contains", mono: true, placeholder: "/checkout" },
      { key: "log", label: "Console text", hint: "Matches log messages", icon: Terminal, tone: "teal", op: "contains", placeholder: "Error message" },
      { key: "event", label: "Exact event name", hint: "Sent with the recorder's track()", icon: Zap, tone: "violet", op: "is", mono: true, placeholder: "checkout_started" },
    ],
  },
  {
    id: "env", label: "Environment", heading: "Environment", icon: MonitorSmartphone, options: [
      { key: "browser", label: "Browser", hint: "Chrome, Safari, Firefox…", icon: Globe, tone: "sky", op: "is", placeholder: "Chrome" },
      { key: "os", label: "Operating system", hint: "macOS, Windows, iOS…", icon: Monitor, tone: "emerald", op: "is", placeholder: "macOS" },
      { key: "min_seconds", label: "Minimum length", hint: "In seconds", icon: Timer, tone: "amber", op: "≥", mono: true, placeholder: "30", suffix: "s" },
    ],
  },
];
const options = categories.flatMap((category) => category.options.map((option) => ({ ...option, category: category.id })));

const enabled = (value?: string) => ["true", "1", "t"].includes(value?.toLowerCase() ?? "");
const isSet = (option: Option, value?: string) => option.placeholder ? !!value : enabled(value);
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches("input:not([type=checkbox]), textarea, select"));

// Dates are UTC days; the API treats `to` as the whole day and defaults to the last 7 days.
const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 10);
const shortDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const presets = [
  { label: "Last 24 hours", from: () => day(1), to: () => day(0) },
  { label: "Last 7 days", from: () => "", to: () => "" },
  { label: "Last 30 days", from: () => day(30), to: () => day(0) },
];

const fieldShell = "flex items-center rounded-full bg-field text-muted-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_7%,transparent),inset_0_1px_2px_rgb(0_0_0/0.04)] transition-shadow focus-within:shadow-(--quiet-hover)";
const bareInput = "min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden";
const keyHint = "h-5 bg-surface-high px-1.5 font-normal text-muted-foreground shadow-[inset_0_-1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent)]";

function DateRange({ from, to, onChange, form }: { from: string; to: string; onChange: (from: string, to: string) => void; form: string }) {
  const [open, setOpen] = useState(false);
  const preset = presets.find((p) => p.from() === from && p.to() === to);
  const range = shortDay.format(new Date(from || day(7))) + " – " + shortDay.format(new Date(to || day(0))) + " · UTC";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="shrink-0">
          <Calendar data-icon="inline-start" />
          <span suppressHydrationWarning>{preset?.label ?? "Custom"}</span>
          <span suppressHydrationWarning className="hidden font-mono text-[12.5px] font-normal text-muted-foreground lg:inline">{range}</span>
          <ChevronDown data-icon="inline-end" className="-mr-1 -ml-0.5 size-[18px]" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-72 gap-0.5 p-1.5">
        {presets.map((p) => (
          <button key={p.label} type="button" className={cn(menuItem, "w-full pr-8 text-left")}
            onClick={() => { onChange(p.from(), p.to()); setOpen(false); }}>
            {p.label}
            {p === preset && <Check className="absolute right-2.5 text-primary!" />}
          </button>
        ))}
        <div className="-mx-1.5 my-1 h-px bg-border" />
        <p className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">Custom range (UTC)</p>
        <div className="grid grid-cols-2 gap-2 px-1">
          <Input type="date" aria-label="From (UTC)" value={from} max={to || undefined} onChange={(event) => onChange(event.target.value, to)} className="h-9 px-2.5 text-[13px]" />
          <Input type="date" aria-label="Through (UTC)" value={to} min={from || undefined} onChange={(event) => onChange(from, event.target.value)} className="h-9 px-2.5 text-[13px]" />
        </div>
        <div className="flex justify-end px-1 pt-2 pb-0.5">
          <Button type="submit" size="sm" form={form} onClick={() => setOpen(false)}>Apply</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function OptionRow({ option, value, onValue, onInvalid }: {
  option: Option; value?: string; onValue: (value: string) => void; onInvalid: () => void;
}) {
  const { key, label, hint, icon: Icon, tone, mono, placeholder, suffix } = option;
  const numeric = key === "min_seconds";
  const event = key === "event";
  return (
    <label className="grid min-h-11 cursor-pointer grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl py-1.5 pr-2.5 pl-1.5 hover:bg-accent has-[:focus-visible]:bg-accent dark:hover:bg-[oklch(0.27_0_0)] dark:has-[:focus-visible]:bg-[oklch(0.27_0_0)]">
      <IconTile tone={tone}><Icon /></IconTile>
      <span className="min-w-0">
        <b className="block text-[13.5px] font-semibold">{label}</b>
        <small className={cn("block truncate text-xs text-muted-foreground", mono && !placeholder && "font-mono")}>{hint}</small>
      </span>
      {placeholder ? (
        <span className={cn(fieldShell, "h-8 w-[180px] gap-1.5 px-3 text-[13px]")}>
          <input data-opt name={key} aria-label={label} defaultValue={value} placeholder={placeholder}
            className={cn(bareInput, mono && "font-mono", "placeholder:text-muted-foreground/80")}
            type={numeric ? "number" : "text"} min={numeric ? 0 : undefined} maxLength={event ? 64 : 512}
            pattern={event ? "[A-Za-z0-9_.:\\-]{1,64}" : undefined}
            title={event ? "Use letters, numbers, underscores, periods, colons, or hyphens." : undefined}
            onChange={(e) => onValue(e.target.value)} onInvalid={onInvalid} />
          {suffix && <span>{suffix}</span>}
        </span>
      ) : (
        <Checkbox data-opt name={key} value="true" aria-label={label} defaultChecked={enabled(value)}
          onCheckedChange={(checked) => onValue(checked === true ? "true" : "")} />
      )}
    </label>
  );
}

function AddFilter({ filters }: { filters: SessionFilters }) {
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const [category, setCategory] = useState(categories[0].id);
  const [find, setFind] = useState("");
  const [draft, setDraft] = useState(filters);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => search.current?.focus());
    const away = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function toggle() {
    const box = wrap.current?.getBoundingClientRect();
    setAlignEnd(!!box && box.left + 600 > window.innerWidth - 16);
    setOpen(!open);
  }

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (event.key === "Escape") {
      setOpen(false);
      trigger.current?.focus();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !target.matches("input[type=number]")) {
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-opt]")].filter((item) => !item.closest("[hidden]"));
      const at = items.indexOf(target), step = event.key === "ArrowDown" ? 1 : -1;
      items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length]?.focus();
      event.preventDefault();
    } else if (event.key.toLowerCase() === "f" && !typing(target)) {
      search.current?.focus();
      event.preventDefault();
    }
  }

  const query = find.trim().toLowerCase();
  const visible = (option: (typeof options)[number]) =>
    query ? (option.label + " " + option.hint).toLowerCase().includes(query) : option.category === category;
  const heading = query ? (options.some(visible) ? "Matching filters" : "No filters match") : categories.find((c) => c.id === category)?.heading;

  return (
    <div ref={wrap} className="relative">
      <Button ref={trigger} type="button" variant="outline" size="sm" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        <Plus data-icon="inline-start" className="size-[18px]" />Add filter
      </Button>
      <div id={panelId} role="dialog" aria-label="Add filter" hidden={!open} onKeyDown={keys}
        className={cn(floatingSurface, "absolute top-full z-40 mt-2.5 grid w-[min(600px,calc(100vw-2rem))] origin-top overflow-hidden sm:grid-cols-[190px_minmax(0,1fr)]",
          "animate-in duration-250 fade-in-0 zoom-in-98 slide-in-from-top-[6px]", alignEnd ? "right-0 origin-top-right" : "left-0 origin-top-left")}>
        <div className="col-span-full border-b p-2.5">
          <label className={cn(fieldShell, "h-9 gap-2.5 px-3.5")}>
            <Search className="size-[18px] shrink-0" aria-hidden />
            <input ref={search} type="search" value={find} onChange={(event) => setFind(event.target.value)}
              placeholder="Find a filter…" aria-label="Find a filter" className={bareInput} />
            <Kbd className={keyHint}>F</Kbd>
          </label>
        </div>
        <div className="grid content-start gap-0.5 border-b bg-surface-box p-2 sm:border-r sm:border-b-0 dark:bg-[oklch(0.2_0_0)]" aria-label="Filter categories">
          {categories.map(({ id, label, icon: Icon, options: items }) => {
            const on = !query && id === category;
            return (
              <button key={id} type="button" aria-pressed={on} onClick={() => { setCategory(id); setFind(""); }}
                className={cn("flex h-9 items-center gap-[9px] rounded-full px-2.5 text-left text-[13.5px] font-medium text-foreground/75 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-[oklch(0.27_0_0)]",
                  on && "bg-tonal font-semibold text-tonal-foreground hover:bg-tonal dark:hover:bg-tonal")}>
                <Icon className={cn("size-[18px]", on ? "text-primary" : "text-muted-foreground")} aria-hidden />{label}
                <span className="ml-auto font-mono text-[11px] font-normal text-muted-foreground">
                  {items.filter((option) => isSet(option, draft[option.key])).length}/{items.length}
                </span>
              </button>
            );
          })}
        </div>
        <div className="grid min-h-[292px] content-start gap-0.5 p-2">
          <h3 className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">{heading}</h3>
          {options.map((option) => (
            <div key={option.key} hidden={!visible(option)}>
              <OptionRow option={option} value={filters[option.key]}
                onValue={(value) => setDraft((previous) => ({ ...previous, [option.key]: value }))}
                onInvalid={() => { setOpen(true); setFind(""); setCategory(option.category); }} />
            </div>
          ))}
        </div>
        <div className="col-span-full flex flex-wrap items-center gap-2.5 border-t bg-surface-box py-[9px] pr-2.5 pl-3.5 text-xs text-muted-foreground dark:bg-[oklch(0.2_0_0)]">
          <span className="hidden items-center gap-2.5 sm:flex">
            <span className="flex gap-1"><Kbd className={keyHint}>↑</Kbd><Kbd className={keyHint}>↓</Kbd></span>move
            <Kbd className={keyHint}>space</Kbd>toggle
            <Kbd className={keyHint}>esc</Kbd>close
          </span>
          <span className="sm:ml-2">All filters must match.</span>
          <Button type="submit" size="sm" className="ml-auto">Apply filters</Button>
        </div>
      </div>
    </div>
  );
}

function Chip({ option, value, href }: { option: Option; value?: string; href: string }) {
  const { label, icon: Icon, op, mono, suffix } = option;
  return (
    <span className="inline-flex h-8 max-w-full min-w-0 items-center overflow-hidden rounded-full bg-(--quiet-bg) text-[13px] shadow-(--quiet-ring) transition-shadow hover:shadow-(--quiet-hover)" title={value}>
      <span className="inline-flex h-full shrink-0 items-center gap-1.5 pr-2.5 pl-3 font-medium text-muted-foreground"><Icon className="size-[17px]" aria-hidden />{label}</span>
      {op && <span className="inline-flex h-full shrink-0 items-center bg-surface-box px-2.5 text-muted-foreground">{op}</span>}
      {op && <span className={cn("truncate px-2.5", mono ? "font-mono text-[12.5px] font-medium" : "font-semibold")}>{value}{suffix && " " + suffix}</span>}
      <Link href={href} aria-label={"Remove " + label} className="inline-flex h-full shrink-0 items-center pr-2.5 pl-1 text-muted-foreground transition-colors hover:text-destructive focus-visible:text-destructive focus-visible:outline-none">
        <X className="size-4" aria-hidden />
      </Link>
    </span>
  );
}

export function Filters({ filters, projects }: { filters: SessionFilters; projects: Project[] }) {
  const formId = useId();
  const userField = useRef<HTMLInputElement>(null);
  const [from, setFrom] = useState(filters.from ?? "");
  const [to, setTo] = useState(filters.to ?? "");
  const applied = options.filter((option) => isSet(option, filters[option.key]));
  const without = (key: FilterKey) => "/sessions?" + sessionQuery({ ...filters, [key]: undefined });
  const filtered = Object.keys(filters).some((key) => key !== "project");

  useEffect(() => {
    const slash = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      event.preventDefault();
      userField.current?.focus();
    };
    document.addEventListener("keydown", slash);
    return () => document.removeEventListener("keydown", slash);
  }, []);

  const projectIcon = <IconTile tone="primary" className="-ml-1.5 size-[22px] rounded-[7px] [&_svg]:size-3.5"><Store className="text-white" /></IconTile>;
  return (
    <form id={formId} action="/sessions" aria-label="Search sessions"
      className="relative z-[5] grid animate-in gap-3 rounded-2xl bg-surface p-3.5 shadow-(--hairline) duration-500 fade-in-0 slide-in-from-bottom-[6px]">
      <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
        <Select name="project" aria-label="Project" defaultValue={filters.project} icon={projectIcon}
          className="max-w-60 shrink-0 hover:text-primary hover:[&_svg:not([class*='text-'])]:text-primary"
          options={projects.map((project) => ({ value: project.id, label: project.name }))} />
        <label className={cn(fieldShell, "order-first h-10 w-full gap-2.5 px-3.5 md:order-none md:w-auto md:flex-1")}>
          <Search className="size-[19px] shrink-0" aria-hidden />
          <input ref={userField} name="user" type="search" aria-label="User" placeholder="Search by name, email, or user ID"
            defaultValue={filters.user} maxLength={512} className={bareInput} />
          <Kbd className={keyHint}>/</Kbd>
        </label>
        <DateRange from={from} to={to} form={formId} onChange={(nextFrom, nextTo) => { setFrom(nextFrom); setTo(nextTo); }} />
        {from && <input type="hidden" name="from" value={from} />}
        {to && <input type="hidden" name="to" value={to} />}
        <Button type="submit" className="ml-auto md:ml-0">Search</Button>
      </div>
      <div role="group" aria-label="Applied filters"
        className="flex flex-wrap items-center gap-2 border-t border-foreground/8 pt-3">
        <span className="mr-0.5 text-[12.5px] font-medium text-muted-foreground">Filters</span>
        {applied.map((option) => <Chip key={option.key} option={option} value={filters[option.key]} href={without(option.key)} />)}
        <AddFilter filters={filters} />
        {filtered && (
          <Link href={"/sessions?" + sessionQuery({ project: filters.project })}
            className="rounded-full px-1.5 text-[13px] font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            Clear filters
          </Link>
        )}
      </div>
    </form>
  );
}

