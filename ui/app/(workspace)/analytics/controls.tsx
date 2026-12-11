import { useRef, useState } from "react";
import { Controller, useFieldArray, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { AppWindow, ArrowLeft, ArrowRight, Calendar, CalendarDays, CalendarRange, Check, ChevronDown, Clock, Info, Link2, Monitor, Play, Plus, Smartphone, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { menuItem } from "@/components/ui/menu-styles";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { FieldMessage, invalid, useZodForm } from "@/lib/form";
import { cn } from "@/lib/utils";
import { DAY_LABELS } from "./metrics";
import { CardHead } from "./parts";

const DAY_ICONS: Record<string, React.ReactNode> = { "1": <Clock />, "7": <CalendarRange />, "30": <CalendarDays /> };

/** A page path as the analytics API matches it: starts with "/", no query, hash, spaces or backslashes. */
const pagePath = z.string().trim().min(1, "Enter a page path.").max(512, "Use at most 512 characters.")
  .startsWith("/", "Start the path with /.").regex(/^[^?#\s\\]*$/, "Leave out ?, #, spaces and backslashes.");

/** Date range picker limited to what the analytics API accepts. `ranges` adds "Dec 3 – 10" to the trigger. */
function DaysSelect({ days, ranges, className, onChange }: {
  days: string; ranges?: Record<string, string>; className?: string; onChange: (days: string) => void;
}) {
  return (
    <Select value={days} onValueChange={onChange} aria-label="Date range" icon={<Calendar />} className={className}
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

const funnelSchema = z.object({
  days: z.string(),
  steps: z.array(z.object({ path: pagePath })).min(2, "A funnel needs at least two steps.").max(8, "Use at most 8 steps."),
});

export function FunnelBuilder({ project, days, steps: initial, ranges, ran }: {
  project: string; days: string; steps: string[]; ranges: Record<string, string>; ran: boolean;
}) {
  const navigate = useNavigate();
  const form = useZodForm(funnelSchema, { days, steps: [...initial, "", ""].slice(0, Math.max(2, initial.length)).map((path) => ({ path })) });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "steps" });
  const steps = useWatch({ control: form.control, name: "steps" });
  const { errors } = form.formState;
  const [copied, setCopied] = useState(false);
  const run = form.handleSubmit((values) => navigate("/analytics?" + new URLSearchParams([
    ["project", project], ["view", "funnel"], ["days", values.days], ...values.steps.map(({ path }) => ["step", path]),
  ])));
  return (
    <form onSubmit={run} noValidate className="overflow-hidden rounded-2xl bg-surface shadow-(--hairline)">
      <CardHead title="Funnel steps" sub="Sessions that visit these pages in this order" className="pb-0.5">
        <Controller control={form.control} name="days" render={({ field }) => <DaysSelect days={field.value} ranges={ranges} onChange={field.onChange} />} />
        <Button type="submit"><Play className="fill-current" />Run funnel</Button>
      </CardHead>
      <div className="px-[22px] pt-[18px] pb-5">
        <ol aria-label="Funnel steps" className="flex flex-wrap items-start gap-[3px]">
          {fields.map((field, i) => {
            const id = `funnel-step-${i}`, error = errors.steps?.[i]?.path, length = steps[i]?.path.length ?? 0;
            return (
              <li key={field.id} className="flex items-start gap-[3px]">
                {i > 0 && <ArrowRight aria-hidden className="mt-3 size-[18px] text-foreground/28" />}
                <div>
                  <span className="inline-flex h-[42px] items-center gap-2 rounded-full bg-(--quiet-bg) px-[5px] shadow-(--quiet-ring) transition-shadow focus-within:shadow-(--quiet-hover) hover:shadow-(--quiet-hover)">
                    <span aria-hidden className="grid size-[30px] place-items-center rounded-full bg-primary bg-linear-to-b from-white/18 to-black/6 text-[13px] font-semibold text-primary-foreground tabular-nums shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]">{i + 1}</span>
                    <input maxLength={512} title="A page path such as /checkout"
                      aria-label={`Step ${i + 1} page path`} placeholder={["/products", "/cart", "/checkout"][i] ?? "/path"}
                      size={Math.max(8, Math.min(32, length + 1))} spellCheck={false} autoComplete="off"
                      {...invalid(id, error)} {...form.register(`steps.${i}.path`)}
                      className="min-w-0 bg-transparent font-mono text-[12.5px] font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground" />
                    <button type="button" disabled={fields.length <= 2} onClick={() => remove(i)}
                      title={fields.length <= 2 ? "A funnel needs at least two steps" : "Remove step"} aria-label={`Remove step ${i + 1}`}
                      className="grid size-[26px] place-items-center rounded-full text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-35">
                      <X className="size-4" />
                    </button>
                  </span>
                  <FieldMessage id={id} error={error} />
                </div>
              </li>
            );
          })}
          {fields.length < 8 && (
            <li>
              <button type="button" onClick={() => append({ path: "" })} title="Add step (up to 8)" aria-label="Add step"
                className="ml-1.5 inline-flex size-[42px] items-center justify-center rounded-full text-primary shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--primary)_35%,transparent)] transition hover:bg-primary/12 focus-visible:outline-2 focus-visible:outline-ring">
                <Plus className="size-[19px]" />
              </button>
            </li>
          )}
        </ol>
        <FieldMessage id="funnel-steps" error={errors.steps?.root} />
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

const clickMapSchema = z.object({ path: pagePath, days: z.string(), device: z.string() });

/** Page box, range and device; every choice loads at once (typed paths on Enter). */
export function ClickMapForm({ project, days, path, device, pages }: {
  project: string; days: string; path: string; device: string; pages: { url: string; views: number }[];
}) {
  const navigate = useNavigate();
  const form = useZodForm(clickMapSchema, { path, days, device });
  const value = useWatch({ control: form.control, name: "path" });
  const error = form.formState.errors.path;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLLabelElement>(null);
  const matches = pages.filter(({ url }) => value === path || url.includes(value));
  return (
    <form noValidate className="relative z-[5] rounded-2xl bg-surface shadow-(--hairline)"
      onSubmit={form.handleSubmit((values) => navigate(clickMapHref(project, values.days, values.device, values.path)))}>
      <div className="flex flex-wrap items-start gap-2.5 p-3">
        <div className="max-w-full">
          <Popover open={open && pages.length > 0} onOpenChange={setOpen}>
            <PopoverAnchor asChild>
              <label ref={anchor} className="group/page inline-flex h-[38px] max-w-full min-w-[300px] cursor-text items-center gap-2 rounded-full bg-(--quiet-bg) pr-3.5 pl-3 text-sm font-medium shadow-(--quiet-ring) transition-shadow focus-within:text-primary focus-within:shadow-(--quiet-hover) hover:shadow-(--quiet-hover)">
                <AppWindow className="size-[18px] text-muted-foreground group-focus-within/page:text-primary" />
                <span className="text-muted-foreground">Page</span>
                <input maxLength={512} title="A page path such as /checkout"
                  aria-label="Page path" placeholder="Pick a page" spellCheck={false} autoComplete="off"
                  size={Math.max(10, Math.min(36, value.length + 1))} onFocus={() => setOpen(true)}
                  {...invalid("click-map-path", error)} {...form.register("path", { onChange: () => setOpen(true) })}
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
          <FieldMessage id="click-map-path" error={error} />
        </div>
        {/* Range and device reload the map of the page on screen, not a half-typed path. */}
        <Controller control={form.control} name="days" render={({ field }) => (
          <DaysSelect days={field.value} className="h-[38px]" onChange={(d) => { field.onChange(d); navigate(clickMapHref(project, d, device, path)); }} />
        )} />
        <Controller control={form.control} name="device" render={({ field }) => (
          <div className="tabs-pill h-[38px]" role="radiogroup" aria-label="Device">
            {([["desktop", "Desktop", Monitor], ["mobile", "Mobile", Smartphone]] as const).map(([id, label, Icon]) => (
              <button key={id} type="button" role="radio" aria-checked={field.value === id} className="tabs-pill-item"
                data-active={field.value === id ? "" : undefined} onClick={() => { field.onChange(id); navigate(clickMapHref(project, days, id, path)); }}>
                <Icon className="size-4" /><span>{label}</span>
              </button>
            ))}
          </div>
        )} />
        <div className="ml-auto flex h-[38px] items-center">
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
