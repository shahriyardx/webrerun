import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate } from "react-router";
import { AppWindow, ArrowLeft, ArrowRight, Calendar, CalendarDays, CalendarRange, Check, ChevronDown, Clock, Info, Link2, Monitor, Play, Plus, Smartphone, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { menuItem } from "@/components/ui/menu-styles";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { DAY_LABELS } from "./metrics";
import { CardHead } from "./parts";

const DAY_ICONS: Record<string, React.ReactNode> = { "1": <Clock />, "7": <CalendarRange />, "30": <CalendarDays /> };
const PATH_PATTERN = "/[^?#\\s\\\\]*";

/** Date range picker limited to what the analytics API accepts. `ranges` adds "Dec 3 – 10" to the trigger. */
function DaysSelect({ days, ranges, className, onChange }: {
  days: string; ranges?: Record<string, string>; className?: string; onChange?: (days: string) => void;
}) {
  return (
    <Select name="days" defaultValue={days} onValueChange={onChange} aria-label="Date range" icon={<Calendar />} className={className}
      contentClassName="min-w-[220px]"
      options={Object.entries(DAY_LABELS).map(([value, label]) => ({
        value, icon: DAY_ICONS[value],
        label: <>
          <span className="in-data-[slot=select]:font-semibold">{label}</span>
          {ranges && <span className="ml-2 hidden font-mono text-[12.5px] font-normal text-muted-foreground in-data-[slot=select]:inline">{ranges[value]}</span>}
        </>,
      }))} />
  );
}

export function FunnelBuilder({ project, days, steps: initial, ranges, ran }: {
  project: string; days: string; steps: string[]; ranges: Record<string, string>; ran: boolean;
}) {
  const [steps, setSteps] = useState(() => [...initial, "", ""].slice(0, Math.max(2, initial.length)));
  const [copied, setCopied] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const addStep = () => {
    flushSync(() => setSteps([...steps, ""]));
    [...(list.current?.querySelectorAll<HTMLInputElement>("input[name=step]") ?? [])].at(-1)?.focus();
  };
  return (
    <form action="/analytics" className="overflow-hidden rounded-2xl bg-surface shadow-(--hairline)">
      <input type="hidden" name="project" value={project} />
      <input type="hidden" name="view" value="funnel" />
      <CardHead title="Funnel steps" sub="Sessions that visit these pages in this order" className="pb-0.5">
        <DaysSelect days={days} ranges={ranges} />
        <Button type="submit"><Play className="fill-current" />Run funnel</Button>
      </CardHead>
      <div ref={list} className="px-[22px] pt-[18px] pb-5">
        <ol aria-label="Funnel steps" className="flex flex-wrap items-center gap-[3px]">
          {steps.map((step, i) => (
            <li key={i} className="flex items-center gap-[3px]">
              {i > 0 && <ArrowRight aria-hidden className="size-[18px] text-foreground/28" />}
              <span className="inline-flex h-[42px] items-center gap-2 rounded-full bg-(--quiet-bg) px-[5px] shadow-(--quiet-ring) transition-shadow focus-within:shadow-(--quiet-hover) hover:shadow-(--quiet-hover)">
                <span aria-hidden className="grid size-[30px] place-items-center rounded-full bg-primary bg-linear-to-b from-white/18 to-black/6 text-[13px] font-semibold text-primary-foreground tabular-nums shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]">{i + 1}</span>
                <input name="step" value={step} required pattern={PATH_PATTERN} maxLength={512} title="A page path such as /checkout"
                  aria-label={`Step ${i + 1} page path`} placeholder={["/products", "/cart", "/checkout"][i] ?? "/path"}
                  size={Math.max(8, Math.min(32, step.length + 1))} spellCheck={false} autoComplete="off"
                  onChange={(e) => setSteps(steps.map((s, k) => (k === i ? e.target.value : s)))}
                  className="min-w-0 bg-transparent font-mono text-[12.5px] font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground" />
                <button type="button" disabled={steps.length <= 2} onClick={() => setSteps(steps.filter((_, k) => k !== i))}
                  title={steps.length <= 2 ? "A funnel needs at least two steps" : "Remove step"} aria-label={`Remove step ${i + 1}`}
                  className="grid size-[26px] place-items-center rounded-full text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-35">
                  <X className="size-4" />
                </button>
              </span>
            </li>
          ))}
          {steps.length < 8 && (
            <li>
              <button type="button" onClick={addStep} title="Add step (up to 8)" aria-label="Add step"
                className="ml-1.5 inline-flex size-[42px] items-center justify-center rounded-full text-primary shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--primary)_35%,transparent)] transition hover:bg-primary/12 focus-visible:outline-2 focus-visible:outline-ring">
                <Plus className="size-[19px]" />
              </button>
            </li>
          )}
        </ol>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-foreground/8 bg-surface-box px-[22px] py-3 text-[12.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><Info className="size-4" />Paths match exactly, query strings ignored · 2 to 8 steps</span>
        {ran && (
          <button type="button" className="ml-auto inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            onClick={() => navigator.clipboard.writeText(location.href).then(() => setCopied(true))}>
            {copied ? <Check className="size-4" /> : <Link2 className="size-4" />}{copied ? "Link copied" : "Copy link"}
          </button>
        )}
      </div>
    </form>
  );
}

/** Click map URL: `path` opens that page's map, no path shows the top pages list. */
export function clickMapHref(project: string, days: string, device: string, path = "") {
  const query = new URLSearchParams({ project, view: "click-map", days, device });
  if (path) query.set("path", path);
  return "/analytics?" + query;
}

/** Page box, range and device; every choice loads at once (typed paths on Enter). */
export function ClickMapForm({ project, days, path, device, pages }: {
  project: string; days: string; path: string; device: string; pages: { url: string; views: number }[];
}) {
  const navigate = useNavigate();
  const [value, setValue] = useState(path);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLLabelElement>(null);
  const matches = pages.filter(({ url }) => value === path || url.includes(value));
  return (
    <form className="relative z-[5] rounded-2xl bg-surface shadow-(--hairline)"
      onSubmit={(e) => { e.preventDefault(); navigate(clickMapHref(project, days, device, value.trim())); }}>
      <div className="flex flex-wrap items-center gap-2.5 p-3">
        <Popover open={open && pages.length > 0} onOpenChange={setOpen}>
          <PopoverAnchor asChild>
            <label ref={anchor} className="group/page inline-flex h-[38px] max-w-full min-w-[300px] cursor-text items-center gap-2 rounded-full bg-(--quiet-bg) pr-3.5 pl-3 text-sm font-medium shadow-(--quiet-ring) transition-shadow focus-within:text-primary focus-within:shadow-(--quiet-hover) hover:shadow-(--quiet-hover)">
              <AppWindow className="size-[18px] text-muted-foreground group-focus-within/page:text-primary" />
              <span className="text-muted-foreground">Page</span>
              <input name="path" value={value} required pattern={PATH_PATTERN} maxLength={512} title="A page path such as /checkout"
                aria-label="Page path" placeholder="Pick a page" spellCheck={false} autoComplete="off"
                size={Math.max(10, Math.min(36, value.length + 1))}
                onFocus={() => setOpen(true)} onChange={(e) => { setValue(e.target.value); setOpen(true); }}
                className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] font-semibold outline-none placeholder:font-normal placeholder:text-muted-foreground" />
              <ChevronDown aria-hidden className="size-4 text-muted-foreground group-focus-within/page:text-primary" />
            </label>
          </PopoverAnchor>
          <PopoverContent className="w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden p-1.5"
            onOpenAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => { if (anchor.current?.contains(e.target as Node)) e.preventDefault(); }}>
            <h6 className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground">Most viewed pages · {DAY_LABELS[days].toLowerCase()}</h6>
            {matches.length ? matches.map(({ url, views }) => (
              <button key={url} type="button" onClick={() => { setOpen(false); navigate(clickMapHref(project, days, device, url)); }}
                className={cn(menuItem, "h-[38px] w-full text-left font-medium hover:bg-accent dark:hover:bg-[oklch(0.27_0_0)]", url === value && "bg-accent text-primary dark:bg-[oklch(0.27_0_0)] [&_svg]:text-primary!")}>
                <AppWindow />
                <span className="min-w-0 truncate font-mono">{url}</span>
                <small className="ml-auto font-mono text-xs text-muted-foreground">{views.toLocaleString("en")}</small>
                {url === value && <Check className="ml-1" />}
              </button>
            )) : <p className="px-2.5 py-2 text-sm text-muted-foreground">No popular page matches. Press Enter to use the typed path.</p>}
            <div className="-mx-1.5 mt-1.5 -mb-1.5 flex items-center gap-2.5 border-t bg-surface-box px-3.5 py-2 text-xs text-muted-foreground">
              <Kbd className="text-muted-foreground">↵</Kbd> use typed path <Kbd className="text-muted-foreground">esc</Kbd> close
            </div>
          </PopoverContent>
        </Popover>
        <DaysSelect days={days} className="h-[38px]" onChange={(d) => navigate(clickMapHref(project, d, device, path))} />
        <div className="tabs-pill h-[38px]" role="radiogroup" aria-label="Device">
          {([["desktop", "Desktop", Monitor], ["mobile", "Mobile", Smartphone]] as const).map(([id, label, Icon]) => (
            <button key={id} type="button" role="radio" aria-checked={device === id} className="tabs-pill-item"
              data-active={device === id ? "" : undefined} onClick={() => navigate(clickMapHref(project, days, id, path))}>
              <Icon className="size-4" /><span>{label}</span>
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center">
          {path ? (
            <Button asChild variant="outline" size="sm">
              <Link to={clickMapHref(project, days, device)}><ArrowLeft />All pages</Link>
            </Button>
          ) : <span className="text-[12.5px] text-muted-foreground">Map opens when you pick a page</span>}
        </div>
      </div>
    </form>
  );
}
