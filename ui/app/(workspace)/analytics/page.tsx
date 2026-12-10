import Link from "next/link";
import { ArrowDownRight, ArrowRight, CircleAlert, Flag, Funnel, LogIn, MousePointerClick, Percent, Pointer, SearchX, TrendingDown, CircleCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { api, ApiError } from "@/lib/api";
import { sessionQuery } from "@/lib/filters";
import type { Project } from "@/lib/models";
import { cn } from "@/lib/utils";
import { ClickMapView } from "./click-map";
import { ClickMapForm, DAY_LABELS, FunnelBuilder } from "./controls";
import { DropoffTable } from "./dropoff-table";
import { funnelSummary, hotSpots, integer, percent, type ClickMap, type FunnelStep, type Spot } from "./metrics";
import { CardHead, EmptyBox, GhostFunnel, PlayDot } from "./parts";

const card = "overflow-hidden rounded-2xl bg-surface shadow-(--hairline) animate-in fade-in-0 slide-in-from-bottom-1.5 duration-500 fill-mode-backwards";
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const DAY = 86_400_000;

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const [params, projects] = await Promise.all([searchParams, api<Project[]>("/api/projects")]);
  const project = projects.find(({ id }) => id === params.project) ?? projects[0];
  const view = params.view === "click-map" ? "click-map" : "funnel";
  const days = params.days === "1" || params.days === "30" ? params.days : "7";
  const path = typeof params.path === "string" ? params.path.trim() : "";
  const steps = (Array.isArray(params.step) ? params.step : typeof params.step === "string" ? [params.step] : [])
    .map((s) => s.trim()).filter(Boolean).slice(0, 8);
  const query = new URLSearchParams({ project: project?.id ?? "", days });
  if (view === "click-map" && path) query.set("path", path);
  if (view === "funnel") steps.forEach((step) => query.append("step", step));

  let funnel: FunnelStep[] | undefined;
  let clickMap: ClickMap | undefined;
  let pages: { url: string; views: number }[] = [];
  let error = "";
  if (project) {
    const tolerate = (cause: unknown) => { if (!(cause instanceof ApiError)) throw cause; return undefined; };
    try {
      if (view === "funnel" && steps.length >= 2) funnel = await api<FunnelStep[]>("/api/analytics/funnel?" + query);
      if (view === "click-map") {
        // Most viewed pages feed the page picker; the picker still works on typed paths without them.
        const [map, overview] = await Promise.all([
          path ? api<ClickMap>("/api/analytics/click-map?" + query) : undefined,
          api<{ pages: { url: string; views: number }[] }>("/api/overview?" + new URLSearchParams({ project: project.id, days })).catch(tolerate),
        ]);
        clickMap = map;
        pages = overview?.pages ?? [];
      }
    } catch (cause) {
      tolerate(cause);
      error = (cause as ApiError).message;
    }
  }

  const { now, ranges } = dateRanges();
  const tab = (id: typeof view, label: string, Icon: typeof Funnel) => (
    <Link className="tabs-pill-item" aria-current={view === id ? "page" : undefined}
      href={"/analytics?" + new URLSearchParams({ project: project?.id ?? "", days, ...(id === "click-map" && { view: id }) })}>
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
          {funnel ? <FunnelResults steps={funnel} project={project.id} days={days} /> : !error && (
            <section className={card}>
              <EmptyBox art={<GhostFunnel />} title="Map a journey to see where people leave">
                Add at least two page paths in the order visitors take them, then run the funnel.
              </EmptyBox>
            </section>
          )}
        </>
      ) : (
        <>
          <ClickMapForm key={query.toString()} project={project.id} days={days} path={path} pages={pages} />
          {error && <ErrorNote message={error} />}
          {clickMap ? <ClickMapResults data={clickMap} path={path} project={project} days={days} now={now} /> : !error && (
            <section className={card}>
              <EmptyBox art={<IconTile tone="primary" size="md"><MousePointerClick /></IconTile>} title="Pick a page to see where people click">
                Choose a page path. We read its most recent recordings and plot every click.
              </EmptyBox>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** Server render time and the "Dec 3 – 10" span each range covers (the API counts back from now, in UTC). */
function dateRanges() {
  const now = Date.now();
  return { now, ranges: Object.fromEntries(Object.keys(DAY_LABELS).map((d) => [d, shortDate.formatRange(now - Number(d) * DAY, now)])) };
}

function ErrorNote({ message }: { message: string }) {
  return <p role="alert" className="rounded-2xl bg-destructive/10 p-4 text-sm text-destructive">{message}</p>;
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
                    <span className={cn("inline-flex h-[26px] items-center gap-0.5 rounded-full bg-surface pr-2.5 pl-1.5 text-[12.5px] font-semibold whitespace-nowrap tabular-nums shadow-(--quiet-ring)",
                      bad && "text-destructive shadow-[0_0_0_1px_color-mix(in_srgb,var(--destructive)_40%,transparent),0_0_0_4px_color-mix(in_srgb,var(--destructive)_10%,transparent)]")}>
                      {bad ? <ArrowDownRight className="size-4" /> : <ArrowRight className="size-4 text-success" />}{percent(step.reached, prev)}%
                    </span>
                  </div>
                )}
                <div aria-hidden className="flex h-[260px] items-end justify-center px-3.5">
                  <div className="flex h-full w-full max-w-[150px] flex-col justify-end">
                    {drop > 0 && (
                      <div style={{ height: drop * 100 + "%" }} className={cn("rounded-t-[12px]",
                        bad ? "bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--destructive)_22%,transparent)_0_6px,color-mix(in_srgb,var(--destructive)_6%,transparent)_6px_12px)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_35%,transparent)]"
                          : "bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--foreground)_7%,transparent)_0_6px,transparent_6px_12px)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_7%,transparent)]")} />
                    )}
                    <div style={{ height: share * 100 + "%" }} className={cn("relative bg-linear-to-b from-white/18 to-black/5",
                      drop > 0 ? "rounded-b-[12px]" : "rounded-[12px]",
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
                  <Link href={`/sessions/${project}/${step.replays[0]}`} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-primary hover:underline">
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

function ClickMapResults({ data, path, project, days, now }: { data: ClickMap; path: string; project: Project; days: string; now: number }) {
  if (!data.clicks) {
    return (
      <section className={card}>
        <EmptyBox art={<IconTile size="md"><MousePointerClick /></IconTile>} title={<>No clicks on <span className="font-mono">{path}</span> yet</>}>
          {data.sample ? `We read ${data.sample} recent ${data.sample === 1 ? "recording" : "recordings"} of this page and found no clicks.`
            : `No recordings visited this page in the ${DAY_LABELS[days].toLowerCase()}.`} Check the path or pick a longer range.
        </EmptyBox>
      </section>
    );
  }
  const spots: Spot[] = hotSpots(data.grid);
  const host = project.origins.map((origin) => (URL.canParse(origin) ? new URL(origin).host : "")).find(Boolean) ?? "";
  const from = days === "7" ? undefined : new Date(now - Number(days) * DAY).toISOString().slice(0, 10);
  const sessions = (flag: "rage_clicks" | "dead_clicks") => "/sessions?" + sessionQuery({ project: project.id, url: path, from, [flag]: "true" });
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <ClickMapView data={data} path={path} host={host} spots={spots} />
      <div className="grid content-start gap-4">
        <section className={cn(card, "grid grid-cols-3 px-2 pt-3.5 pb-4")} style={{ animationDelay: "0.1s" }}>
          {([
            [integer.format(data.clicks), null, "Clicks"],
            [String(data.sessions), " / " + data.sample, "Readable"],
            [(data.clicks / Math.max(1, data.sessions)).toFixed(1), null, "Per session"],
          ] as const).map(([value, extra, label]) => (
            <div key={label} className="border-l border-foreground/8 px-3.5 first:border-l-0">
              <b className="block text-[22px] font-semibold tracking-[-0.02em] tabular-nums">{value}{extra && <span className="text-[15px] font-medium text-muted-foreground">{extra}</span>}</b>
              <small className="text-xs text-muted-foreground">{label}</small>
            </div>
          ))}
        </section>

        <section className={card} style={{ animationDelay: "0.14s" }}>
          <CardHead title="Hot spots" sub="Busiest areas of the viewport" />
          <ol className="grid gap-0.5 px-2.5 pt-2 pb-2.5">
            {spots.map((spot, i) => (
              <li key={i} className="grid grid-cols-[26px_46px_1fr_auto] items-center gap-3 rounded-[14px] px-2.5 py-2 transition-colors hover:bg-surface-box">
                <span className={cn("grid size-6 place-items-center rounded-full bg-surface-high text-[11.5px] font-bold", i === 0 && "bg-red-500 text-white")}>{i + 1}</span>
                <span aria-hidden className="relative aspect-[5/3] w-[46px] rounded-[5px] bg-surface-high shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]">
                  <i className="absolute -mt-1 -ml-1 size-2 rounded-full bg-red-500 shadow-[0_0_0_3px_rgb(239_68_68/0.25)]" style={{ left: spot.x + "%", top: spot.y + "%" }} />
                </span>
                <div className="min-w-0">
                  <b className="block text-[13.5px] font-semibold">{spot.name}</b>
                  <small className="font-mono text-[11.5px] text-muted-foreground">x {Math.round(spot.x)}% · y {Math.round(spot.y)}%</small>
                </div>
                <div className="text-right font-semibold tabular-nums">
                  {integer.format(spot.clicks)}<small className="block text-xs font-medium text-muted-foreground">{percent(spot.clicks, data.clicks)}%</small>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className={card} style={{ animationDelay: "0.18s" }}>
          <CardHead title="Frustration on this page" sub="Open matching recordings in Sessions" />
          <div className="grid gap-2 px-3 pt-2.5 pb-3.5">
            {([
              ["rage_clicks", "pink", MousePointerClick, "Rage clicks", <>Sessions on <span className="font-mono">{path}</span> with rage clicks</>],
              ["dead_clicks", "amber", Pointer, "Dead clicks", "Clicks that changed nothing"],
            ] as const).map(([flag, tone, Icon, title, sub]) => (
              <Link key={flag} href={sessions(flag)}
                className="grid grid-cols-[40px_1fr_auto] items-center gap-x-3 rounded-xl bg-surface-box p-3 transition hover:bg-surface hover:shadow-(--quiet-hover)">
                <IconTile tone={tone} size="md"><Icon /></IconTile>
                <div className="min-w-0"><b className="block font-semibold">{title}</b><small className="text-[12.5px] text-muted-foreground">{sub}</small></div>
                <ArrowRight className="size-5 text-primary" />
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
