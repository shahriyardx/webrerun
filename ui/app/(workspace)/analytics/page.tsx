import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowDownRight, ArrowRight, CircleAlert, Flag, Funnel, LogIn, MousePointerClick, Percent, SearchX, TrendingDown, CircleCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { Loading } from "@/components/page-state";
import type { Project } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { useWorkspace } from "../workspace";
import { cn } from "@/lib/utils";
import { ClickMapView } from "./click-map";
import { ClickMapForm, clickMapHref, FunnelBuilder } from "./controls";
import { DropoffTable } from "./dropoff-table";
import { DAY_LABELS, funnelSummary, integer, percent, type ClickMap, type FunnelStep } from "./metrics";
import { CardHead, EmptyBox, GhostFunnel, PlayDot } from "./parts";

const card = "overflow-hidden rounded-card bg-surface shadow-(--hairline) animate-in fade-in-0 slide-in-from-bottom-1.5 duration-500 fill-mode-backwards";
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const DAY = 86_400_000;

export default function AnalyticsPage() {
  const [params] = useSearchParams();
  const { projects } = useWorkspace();
  const project = projects.find(({ id }) => id === params.get("project")) ?? projects[0];
  const view = params.get("view") === "click-map" ? "click-map" : "funnel";
  const days = params.get("days") === "1" || params.get("days") === "30" ? params.get("days")! : "7";
  const path = params.get("path")?.trim() ?? "";
  const device = params.get("device") === "mobile" ? "mobile" : "desktop";
  const steps = params.getAll("step").map((s) => s.trim()).filter(Boolean).slice(0, 8);
  const query = new URLSearchParams({ project: project?.id ?? "", days });
  if (view === "click-map" && path) {
    query.set("path", path);
    query.set("device", device);
  }
  if (view === "funnel") steps.forEach((step) => query.append("step", step));

  const funnelResult = useApi<FunnelStep[]>(project && view === "funnel" && steps.length >= 2 ? "/api/analytics/funnel?" + query : null);
  const clickMapResult = useApi<ClickMap>(project && view === "click-map" && path ? "/api/analytics/click-map?" + query : null);
  // Most viewed pages feed the page picker; the picker still works on typed paths without them.
  const overview = useApi<{ pages: { url: string; views: number }[] }>(project && view === "click-map"
    ? "/api/overview?" + new URLSearchParams({ project: project.id, days }) : null);
  const funnel = funnelResult.data;
  const clickMap = clickMapResult.data;
  const pages = overview.data?.pages ?? [];
  // Without a page the top pages list is the content, so its failure is shown too.
  const error = (funnelResult.error ?? clickMapResult.error ?? (path ? undefined : overview.error))?.message ?? "";
  const loading = funnelResult.loading || clickMapResult.loading || (view === "click-map" && !path && overview.loading);

  const [{ now, ranges }] = useState(dateRanges);
  const tab = (id: typeof view, label: string, Icon: typeof Funnel) => (
    <Link className="tabs-pill-item" aria-current={view === id ? "page" : undefined}
      to={"/analytics?" + new URLSearchParams({ project: project?.id ?? "", days, ...(id === "click-map" && { view: id }) })}>
      <Icon className="size-4" /><span>{label}</span>
    </Link>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="mb-1.5 flex flex-wrap items-end gap-4">
        <div>
          <h1 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">Behavior analytics</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">Follow page journeys and see where visitors click.</p>
        </div>
        {project && <nav className="tabs-pill ml-auto shrink-0 whitespace-nowrap" aria-label="Analytics views">{tab("funnel", "Funnels", Funnel)}{tab("click-map", "Click maps", MousePointerClick)}</nav>}
      </div>
      {!project ? <p className="empty-state">No recording projects available.</p> : view === "funnel" ? (
        <>
          <FunnelBuilder key={query.toString()} project={project.id} days={days} steps={steps} ranges={ranges} ran={!!funnel} />
          {error && <ErrorNote message={error} />}
          {loading ? <Loading shape="panel" /> : funnel ? <FunnelResults steps={funnel} project={project.id} days={days} /> : !error && (
            <section className={card}>
              <EmptyBox art={<GhostFunnel />} title="Map a journey to see where people leave">
                Add at least two page paths in the order visitors take them, then run the funnel.
              </EmptyBox>
            </section>
          )}
        </>
      ) : (
        <>
          <ClickMapForm key={query.toString()} project={project.id} days={days} path={path} device={device} pages={pages} />
          {error && <ErrorNote message={error} />}
          {loading ? <Loading shape="panel" /> : clickMap ? <ClickMapResults data={clickMap} path={path} project={project} days={days} device={device} now={now} />
            : !path && !error && <TopPages pages={pages} project={project.id} days={days} device={device} />}
        </>
      )}
    </div>
  );
}

/** Page load time and the "Dec 3 – 10" span each range covers (the API counts back from now, in UTC). */
function dateRanges() {
  const now = Date.now();
  return { now, ranges: Object.fromEntries(Object.keys(DAY_LABELS).map((d) => [d, shortDate.formatRange(now - Number(d) * DAY, now)])) };
}

function ErrorNote({ message }: { message: string }) {
  return <p role="alert" className="rounded-card bg-destructive/10 p-4 text-sm text-destructive">{message}</p>;
}

function Kpi({ tone, icon: Icon, label, value, unit, children, delay }: {
  tone: TileTone; icon: typeof Funnel; label: string; value: string; unit?: string; children: React.ReactNode; delay: number;
}) {
  return (
    <div className={cn(card, "px-5 py-[18px]")} style={{ animationDelay: delay + "s" }}>
      <div className="flex items-center gap-2.5">
        <IconTile tone={tone}><Icon /></IconTile>
        <span className="font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="mt-3.5 mb-2 text-[32px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
        {value}{unit && <small className="text-lg font-medium text-muted-foreground">{unit}</small>}
      </div>
      <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-muted-foreground">{children}</div>
    </div>
  );
}

const Mono = ({ children }: { children: React.ReactNode }) => <span className="min-w-0 truncate font-mono">{children}</span>;

function FunnelResults({ steps, project, days }: { steps: FunnelStep[]; project: string; days: string }) {
  const { entered, completed, worst } = funnelSummary(steps);
  const last = steps.length - 1;
  if (!entered) {
    return (
      <section className={card}>
        <EmptyBox art={<IconTile size="md"><SearchX /></IconTile>} title="Nobody started this journey">
          No recordings visited <span className="font-mono">{steps[0].path}</span> in the {DAY_LABELS[days].toLowerCase()}. Check the path or pick a longer range.
        </EmptyBox>
      </section>
    );
  }
  const columns = { gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` };
  return (
    <>
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi tone="primary" icon={LogIn} label="Entered funnel" value={integer.format(entered)} delay={0}>
          sessions viewed <Mono>{steps[0].path}</Mono>
        </Kpi>
        <Kpi tone="emerald" icon={CircleCheck} label="Completed" value={integer.format(completed)} delay={0.05}>
          reached <Mono>{steps[last].path}</Mono>
        </Kpi>
        <Kpi tone="violet" icon={Percent} label="Overall conversion" value={percent(completed, entered)} unit="%" delay={0.1}>
          from step 1 to step {steps.length}
        </Kpi>
        <Kpi tone="red" icon={TrendingDown} label="Biggest drop-off" delay={0.15}
          value={worst < 0 ? "0.0" : percent(steps[worst].dropped, steps[worst].reached)} unit="%">
          {worst < 0 ? "Nobody left between steps" : <>
            <Badge variant="destructive">{integer.format(steps[worst].dropped)} left</Badge>at <Mono>{steps[worst].path}</Mono>
          </>}
        </Kpi>
      </section>

      <section className={card} style={{ animationDelay: "0.18s" }}>
        <CardHead title="Conversion funnel" sub={`${DAY_LABELS[days]} · ${steps.length} steps · counted per session`}>
          <div className="flex flex-wrap gap-4 text-[12.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-chart-1" />Reached step</span>
            <span className="inline-flex items-center gap-1.5">
              <i className="size-2.5 rounded-[3px] bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--foreground)_25%,transparent)_0_2px,transparent_2px_4px)]" />Dropped before step
            </span>
          </div>
        </CardHead>
        <div className="relative grid px-[22px] pt-2.5" style={columns}>
          <div aria-hidden className="pointer-events-none absolute inset-x-[22px] top-2.5 grid h-[260px] grid-rows-4">
            {[1, 0.75, 0.5, 0.25].map((f) => (
              <span key={f} className="relative border-t border-dashed border-foreground/8">
                <span className="absolute -top-[9px] right-0 bg-surface pl-1.5 font-mono text-[10.5px] font-medium text-muted-foreground">{compact.format(entered * f)}</span>
              </span>
            ))}
          </div>
          {steps.map((step, i) => {
            const prev = i ? steps[i - 1].reached : step.reached, share = step.reached / entered, bad = i - 1 === worst;
            const drop = (prev - step.reached) / entered;
            return (
              <div key={i} className="relative min-w-0">
                {i > 0 && (
                  <div className="absolute left-0 z-[2] -translate-x-1/2 -translate-y-1/2" style={{ top: 260 - 130 * (prev / entered) - 40 }}>
                    <span className={cn("inline-flex h-[26px] items-center gap-0.5 rounded-control bg-surface pr-2.5 pl-1.5 text-[12.5px] font-semibold whitespace-nowrap tabular-nums shadow-(--quiet-ring)",
                      bad && "text-destructive shadow-[0_0_0_1px_color-mix(in_srgb,var(--destructive)_40%,transparent),0_0_0_4px_color-mix(in_srgb,var(--destructive)_10%,transparent)]")}>
                      {bad ? <ArrowDownRight className="size-4" /> : <ArrowRight className="size-4 text-success" />}{percent(step.reached, prev)}%
                    </span>
                  </div>
                )}
                <div aria-hidden className="flex h-[260px] items-end justify-center px-3.5">
                  <div className="flex h-full w-full max-w-[150px] flex-col justify-end">
                    {drop > 0 && (
                      <div style={{ height: drop * 100 + "%" }} className={cn("rounded-t-control",
                        bad ? "bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--destructive)_22%,transparent)_0_6px,color-mix(in_srgb,var(--destructive)_6%,transparent)_6px_12px)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
                          : "bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--foreground)_7%,transparent)_0_6px,transparent_6px_12px)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_7%,transparent)]")} />
                    )}
                    <div style={{ height: share * 100 + "%" }} className={cn("relative bg-linear-to-b from-white/18 to-black/5",
                      drop > 0 ? "rounded-b-control" : "rounded-control",
                      i === last ? "bg-chart-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_6px_18px_-8px_color-mix(in_srgb,var(--chart-2)_70%,transparent)]"
                        : "bg-chart-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_6px_18px_-8px_color-mix(in_srgb,var(--chart-1)_70%,transparent)]")}>
                      <b className={cn("absolute inset-x-0 text-center text-[13px] font-semibold tabular-nums",
                        share < 0.12 ? "bottom-full mb-1 text-foreground" : "top-2.5 text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.2)]")}>
                        {percent(step.reached, entered)}%
                      </b>
                    </div>
                  </div>
                </div>
                <div className="grid justify-items-center gap-[3px] px-3 pt-3.5 pb-[18px] text-center">
                  <span className="text-[11.5px] font-semibold tracking-[.04em] text-muted-foreground uppercase">Step {i + 1}</span>
                  <span className="max-w-full truncate font-mono text-[12.5px] font-medium" title={step.path}>{step.path}</span>
                  <span className="mt-1 text-xl font-semibold tracking-[-0.02em] tabular-nums">{integer.format(step.reached)}</span>
                  <span className="text-[12.5px] text-muted-foreground">sessions</span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="grid border-t border-foreground/8" style={columns}>
          {steps.map((step, i) => (
            <div key={i} className={cn("grid content-center justify-items-center gap-1.5 border-l border-foreground/6 px-4 pt-3.5 pb-4 text-center first:border-l-0",
              i === worst && "bg-linear-to-b from-destructive/10 to-transparent")}>
              {i === last ? <>
                <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-success"><Flag className="size-[18px] fill-current" />Completed</span>
                <span className="text-[13px] text-muted-foreground"><b className="font-semibold text-foreground tabular-nums">{percent(completed, entered)}%</b> of starters</span>
              </> : <>
                {i === worst && <Badge variant="destructive"><CircleAlert />Biggest drop-off</Badge>}
                <span className="text-[13px] text-muted-foreground">
                  <b className={cn("font-semibold text-foreground tabular-nums", i === worst && "text-destructive")}>{integer.format(step.dropped)}</b> left here · {percent(step.dropped, step.reached)}%
                </span>
                {step.replays[0] && (
                  <Link to={`/sessions/${project}/${step.replays[0]}`} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-primary hover:underline">
                    <PlayDot />Watch drop-offs
                  </Link>
                )}
              </>}
            </div>
          ))}
        </div>
      </section>

      {steps.slice(0, -1).some((s) => s.dropped) && <DropoffTable steps={steps} worst={worst} project={project} />}
    </>
  );
}

function ClickMapResults({ data, path, project, days, device, now }: { data: ClickMap; path: string; project: Project; days: string; device: string; now: number }) {
  if (!data.clicks && !data.rage && !data.dead) {
    return (
      <section className={card}>
        <EmptyBox art={<IconTile size="md"><SearchX /></IconTile>} title={<>No {device} clicks on <span className="font-mono">{path}</span> yet</>}>
          No recorded clicks match this page and device in the {DAY_LABELS[days].toLowerCase()}. Check the path, switch device, or pick a longer range.
        </EmptyBox>
      </section>
    );
  }
  const host = project.origins.map((origin) => (URL.canParse(origin) ? new URL(origin).host : "")).find(Boolean) ?? "";
  const from = days === "7" ? undefined : new Date(now - Number(days) * DAY).toISOString().slice(0, 10);
  return <ClickMapView data={data} path={path} host={host} project={project.id} device={device} from={from} />;
}

/** Start of the click map view: the most visited pages, each one click from its map. */
function TopPages({ pages, project, days, device }: { pages: { url: string; views: number }[]; project: string; days: string; device: string }) {
  const top = pages[0]?.views || 1;
  return (
    <section className={card}>
      {/* The overview API counts page visits across all devices. */}
      <CardHead title="Pages with the most visits" sub={`${DAY_LABELS[days]} · visits from all devices`} />
      {pages.length ? (
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(80px,260px)_90px_auto] text-[13px]">
          <div className="col-span-full grid grid-cols-subgrid border-t border-foreground/7 text-xs font-medium text-muted-foreground">
            <span className="px-[22px] py-[9px]">Page</span><span className="col-span-2 px-3 py-[9px]">Visits</span><span />
          </div>
          {pages.map(({ url, views }) => (
            <Link key={url} to={clickMapHref(project, days, device, url)}
              className="col-span-full grid grid-cols-subgrid items-center border-t border-foreground/7 transition-colors hover:bg-surface-box focus-visible:outline-2 focus-visible:-outline-offset-2">
              <span className="min-w-0 truncate px-[22px] py-[11px] font-mono text-[12.5px]">{url}</span>
              <span aria-hidden className="block px-3">
                <span className="block h-1.5 overflow-hidden rounded-full bg-surface-high">
                  <i className="block h-full rounded-full bg-primary" style={{ width: (views / top) * 100 + "%" }} />
                </span>
              </span>
              <span className="px-3 text-right tabular-nums">{integer.format(views)}</span>
              <span className="inline-flex items-center justify-end gap-1 pr-[22px] pl-3 font-medium whitespace-nowrap text-primary">Open map<ArrowRight className="size-4" /></span>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyBox art={<IconTile tone="primary" size="md"><MousePointerClick /></IconTile>} title={`No page visits in the ${DAY_LABELS[days].toLowerCase()}`}>
          Type a page path above to open its click map, or pick a longer range.
        </EmptyBox>
      )}
    </section>
  );
}
