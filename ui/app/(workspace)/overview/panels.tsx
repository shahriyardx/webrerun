import { Link } from "react-router";
import { ArrowDownRight, ArrowUpRight, Bug, Clock3, CloudOff, Database, FileText, Globe, TriangleAlert, Users, Video } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";
import { type SessionFilters, sessionQuery } from "@/lib/filters";
import { duration, formatBytes } from "@/lib/format";
import type { Session } from "@/lib/models";
import type { ActivityHour } from "./activity-chart";
import { change, share } from "./metrics";

type Totals = {
  sessions: number;
  unique_users: number;
  identified_sessions: number;
  error_sessions: number;
  failed_requests: number;
  network_requests: number;
  median_duration_ms: number;
  pageviews: number;
};

type Storage = { screen_bytes: number; index_bytes: number; retained_sessions: number; oldest_started_at: number };

export type Overview = {
  from: number;
  to: number;
  current: Totals;
  previous: Totals;
  comparison_available: boolean;
  hourly: ActivityHour[];
  top_errors: { message: string; sessions: number }[];
  browsers: { browser: string; sessions: number }[];
  pages: { url: string; views: number }[];
  storage?: Storage;
  recent: Session[];
  live_sessions: number;
};

const integer = new Intl.NumberFormat("en");
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const retainedDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const textEncoder = new TextEncoder();

export function sessionListHref(filters: SessionFilters) {
  return "/sessions?" + sessionQuery(filters);
}

function percentage(rate: number | null) {
  return rate === null ? "—" : decimal.format(rate) + "%";
}

function Trend({ delta, unit, favorable }: { delta: number | null; unit: string; favorable?: boolean }) {
  if (delta === null) return <Badge variant="secondary">No baseline</Badge>;
  const direction = Math.abs(delta) < .05 ? 0 : Math.sign(delta);
  const sign = direction < 0 ? "−" : direction > 0 ? "+" : "";
  const Arrow = direction < 0 ? ArrowDownRight : ArrowUpRight;
  return (
    <Badge variant={!direction ? "secondary" : favorable === false ? "destructive" : favorable ? "success" : "secondary"}>
      {direction !== 0 && <Arrow aria-hidden />}{sign}{decimal.format(direction ? Math.abs(delta) : 0)}{unit}
    </Badge>
  );
}

function Sparkline({ data, field, color }: { data: ActivityHour[]; field: "sessions" | "error_sessions"; color: string }) {
  if (data.length < 2 || !data.some((hour) => hour[field])) return <div className="h-11" aria-hidden />;
  const maximum = Math.max(...data.map((hour) => hour[field]));
  const points = data.map((hour, index) => `${(index / (data.length - 1) * 200).toFixed(1)},${(40 - hour[field] / maximum * 34).toFixed(1)}`);
  const id = "spark-" + field;
  return (
    <svg className="-mx-5 mt-3 block h-11 w-[calc(100%+2.5rem)]" viewBox="0 0 200 44" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={"0,44 " + points.join(" ") + " 200,44"} fill={"url(#" + id + ")"} />
      <polyline points={points.join(" ")} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function OverviewStats({ overview, days }: { overview: Overview; days: number }) {
  const { current, previous, comparison_available } = overview;
  const errorRate = share(current.error_sessions, current.sessions);
  const identifiedShare = share(current.identified_sessions, current.sessions);
  const failureRate = share(current.failed_requests, current.network_requests);
  const compareLabel = days === 7 ? "vs last week" : days === 1 ? "vs prior 24h" : "vs prior 30 days";
  const stats = [
    { title: "Sessions", value: integer.format(current.sessions), delta: change(current.sessions, previous.sessions),
      favorableWhenUp: true, spark: "sessions" as const, icon: Video, tone: "primary" as TileTone, color: "var(--chart-1)" },
    { title: "Unique users", value: integer.format(current.unique_users), delta: change(current.unique_users, previous.unique_users),
      favorableWhenUp: true, icon: Users, tone: "emerald" as TileTone,
      note: identifiedShare === null ? "No sessions to identify" : percentage(identifiedShare) + " of sessions identified",
      definition: "Distinct recorded user IDs, using email when a user ID is unavailable." },
    { title: "Sessions with errors", value: percentage(errorRate),
      delta: change(errorRate, share(previous.error_sessions, previous.sessions), "points"), unit: " pt",
      favorableWhenUp: false, note: integer.format(current.error_sessions) + " affected sessions",
      icon: TriangleAlert, tone: "red" as TileTone, spark: "error_sessions" as const, color: "var(--destructive)" },
    { title: "Failed requests", value: integer.format(current.failed_requests), delta: change(current.failed_requests, previous.failed_requests),
      favorableWhenUp: false, icon: CloudOff, tone: "amber" as TileTone,
      note: failureRate === null ? "No requests recorded" : percentage(failureRate) + " of requests" },
    { title: "Median session", value: current.sessions ? duration(current.median_duration_ms) : "—",
      delta: change(current.sessions ? current.median_duration_ms : null, previous.sessions ? previous.median_duration_ms : null),
      icon: Clock3, tone: "violet" as TileTone,
      note: current.sessions ? decimal.format(current.pageviews / current.sessions) + " pages per session on average" : undefined },
  ];

  return (
    <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" aria-label="Overview metrics">
      {stats.map(({ title, value, delta, unit = "%", favorableWhenUp, spark, note, definition, icon: Icon, tone, color }) => (
        <Card key={title} className="min-w-0 gap-0 pb-0">
          <CardHeader className="flex items-center gap-2.5">
            <IconTile tone={tone}><Icon /></IconTile>
            <CardTitle title={definition} className="font-medium text-muted-foreground"><h2>{title}</h2></CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            <p className="mt-4 text-[2rem] leading-none font-semibold tracking-[-0.03em] tabular-nums">{value}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {comparison_available ? (
                <>
                  <Trend delta={delta} unit={unit} favorable={delta === null || favorableWhenUp === undefined ? undefined : (delta > 0) === favorableWhenUp} />
                  {delta !== null && <span>{compareLabel}</span>}
                </>
              ) : <span>Comparison unavailable</span>}
            </div>
            {note && <p className="mt-1.5 text-xs text-muted-foreground">{note}</p>}
            <div className="mt-auto">
              {spark ? <Sparkline data={overview.hourly} field={spark} color={color!} /> : <div className="h-5" aria-hidden />}
            </div>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

function Rankings({ title, description, entries, empty, errors = false, icon: Icon, tone }: {
  title: string;
  description: string;
  icon: typeof Globe;
  tone: TileTone;
  entries: { label: string; value: number; href?: string }[];
  empty: string;
  errors?: boolean;
}) {
  const top = entries[0]?.value ?? 0;
  return (
    <Card className="min-w-0 gap-4">
      <CardHeader className="flex items-center gap-3">
        <IconTile tone={tone}><Icon /></IconTile>
        <div className="grid gap-0.5"><CardTitle className="text-base"><h2>{title}</h2></CardTitle><CardDescription>{description}</CardDescription></div>
      </CardHeader>
      <CardContent>
        {!entries.length ? <p className="py-6 text-sm text-muted-foreground">{empty}</p> : (
          <ul className="grid gap-2.5">
            {entries.map(({ label, value, href }) => (
              <li key={label} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5">
                {href ? (
                  <Link to={href} className="truncate rounded-sm font-mono text-xs hover:text-primary hover:underline" title={label}>{label}</Link>
                ) : <span className="truncate font-mono text-xs" title={label}>{label}</span>}
                <span className="text-xs font-semibold tabular-nums">{integer.format(value)}</span>
                <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <span className={cn("block h-full rounded-full", errors ? "bg-destructive" : "bg-chart-1")} style={{ width: percentage(share(value, top)) }} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function TopErrors({ errors, filters }: { errors: Overview["top_errors"]; filters: SessionFilters }) {
  return (
    <Rankings title="Top errors" description="By affected sessions" empty="No console errors in this period." errors icon={Bug} tone="red"
      entries={errors.map(({ message, sessions }) => ({
        label: message,
        value: sessions,
        href: message && textEncoder.encode(message).length <= 512
          ? sessionListHref({ ...filters, log: message, errors: "true" }) : undefined,
      }))} />
  );
}

export function VisitedPages({ pages }: { pages: Overview["pages"] }) {
  return (
    <Rankings title="Most visited pages" description="Page views" empty="No page views in this period." icon={FileText} tone="sky"
      entries={pages.map(({ url, views }) => ({ label: url, value: views }))} />
  );
}

export function BrowserShare({ browsers }: { browsers: Overview["browsers"] }) {
  const known = browsers.slice(0, browsers.length > 5 ? 4 : 5);
  const remainder = browsers.slice(known.length).reduce((sum, browser) => sum + browser.sessions, 0);
  const groups = remainder ? [...known, { browser: "Other browsers", sessions: remainder }] : known;
  const total = groups.reduce((sum, browser) => sum + browser.sessions, 0);
  const legend = [];
  let cursor = 0;
  for (const [index, { browser, sessions }] of groups.entries()) {
    const start = cursor;
    const rate = share(sessions, total) ?? 0;
    cursor += rate;
    legend.push({ browser, rate, color: `var(--chart-${index + 1})`, start, end: cursor });
  }
  const arcs = legend.map(({ color, start, end }) => `${color} ${start}% ${end}%`).join(", ");

  return (
    <Card className="min-w-0 gap-4">
      <CardHeader className="flex items-center gap-3">
        <IconTile tone="violet"><Globe /></IconTile>
        <div className="grid gap-0.5"><CardTitle className="text-base"><h2>Browsers</h2></CardTitle><CardDescription>Share of sessions</CardDescription></div>
      </CardHeader>
      <CardContent>
        {total ? (
          <div className="flex flex-wrap items-center gap-4">
            <div className="grid size-24 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${arcs})` }} aria-hidden>
              <div className="grid size-[4.5rem] place-items-center rounded-full bg-surface text-center">
                <div><span className="block text-lg leading-none font-semibold tabular-nums">{integer.format(browsers.length)}</span><span className="text-[.625rem] text-muted-foreground">{browsers.length === 1 ? "browser" : "browsers"}</span></div>
              </div>
            </div>
            <ul className="flex min-w-24 flex-1 flex-col gap-2 text-xs">
              {legend.map(({ browser, rate, color }) => (
                <li key={browser} className="flex items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: color }} aria-hidden />
                  <span className="min-w-0 break-words">{browser}</span>
                  <strong className="ml-auto font-medium tabular-nums">{percentage(rate)}</strong>
                </li>
              ))}
            </ul>
          </div>
        ) : <p className="py-6 text-sm text-muted-foreground">No sessions in this period.</p>}
      </CardContent>
    </Card>
  );
}

export function StorageBreakdown({ storage }: { storage: Storage }) {
  const total = storage.screen_bytes + storage.index_bytes;
  const screenShare = share(storage.screen_bytes, total) ?? 0;
  const facts = [
    ["Screen data", formatBytes(storage.screen_bytes)],
    ["Search index", formatBytes(storage.index_bytes)],
    ["Avg. screen data per session", storage.retained_sessions ? formatBytes(Math.round(storage.screen_bytes / storage.retained_sessions)) : "—"],
    ["Oldest retained session", storage.oldest_started_at ? retainedDate.format(storage.oldest_started_at) : "—"],
  ];

  return (
    <Card className="min-w-0 gap-4">
      <CardHeader className="flex items-center gap-3">
        <IconTile tone="teal"><Database /></IconTile>
        <div className="grid gap-0.5"><CardTitle className="text-base"><h2>Storage</h2></CardTitle><CardDescription>All projects · retained recordings and index</CardDescription></div>
      </CardHeader>
      <CardContent>
        <p className="text-[1.625rem] leading-none font-semibold tracking-tight tabular-nums">{formatBytes(total)}</p>
        <div className="my-3 flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          {total > 0 && <>
            <span className="bg-chart-1" style={{ width: screenShare + "%" }} />
            <span className="flex-1 bg-chart-2" />
          </>}
        </div>
        <dl className="grid grid-cols-2 gap-2">
          {facts.map(([label, value]) => (
            <div key={label} className="rounded-xl bg-surface-box px-3 py-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
