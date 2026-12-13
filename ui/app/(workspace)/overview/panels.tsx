import type { ReactNode } from "react";
import { Link } from "react-router";
import { ArrowDown, ArrowRight, ArrowUp, Bug, CircleCheck, Clock3, CloudOff, Globe, Users, Video } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

/** "24 hours", "7 days" or "30 days". */
export function periodName(days: number) {
  return days === 1 ? "24 hours" : days + " days";
}

/** A baseline exists only when the previous period was queried and recorded something. */
export function hasBaseline(overview: Overview) {
  return overview.comparison_available && overview.previous.sessions > 0;
}

function percentage(rate: number | null) {
  return rate === null ? "—" : decimal.format(rate) + "%";
}

function Trend({ delta, unit, favorable }: { delta: number; unit: string; favorable?: boolean }) {
  const direction = Math.abs(delta) < .05 ? 0 : Math.sign(delta);
  const Arrow = direction < 0 ? ArrowDown : ArrowUp;
  const tone = !direction || favorable === undefined ? "secondary" : (direction > 0) === favorable ? "success" : "destructive";
  return (
    <Badge variant={tone} className="gap-0.5 px-1.5 tracking-normal">
      {direction !== 0 && <Arrow aria-hidden />}
      {direction > 0 ? <span className="sr-only">up </span> : direction < 0 && <span className="sr-only">down </span>}
      {decimal.format(direction ? Math.abs(delta) : 0)}{unit}
    </Badge>
  );
}

export function OverviewStats({ overview, days }: { overview: Overview; days: number }) {
  const { current, previous } = overview;
  const baseline = hasBaseline(overview);
  const errorRate = share(current.error_sessions, current.sessions);
  const identifiedShare = share(current.identified_sessions, current.sessions);
  const failureRate = share(current.failed_requests, current.network_requests);
  const sessionsDelta = change(current.sessions, previous.sessions);
  const compareLabel = days === 7 ? "vs last week" : days === 1 ? "vs prior 24 hours" : "vs prior 30 days";
  const stats = [
    { title: "Sessions", value: integer.format(current.sessions), delta: sessionsDelta, up: true, icon: Video, color: "text-chart-1",
      note: baseline && sessionsDelta !== null ? compareLabel : "in the last " + periodName(days) },
    { title: "Unique users", value: integer.format(current.unique_users), delta: change(current.unique_users, previous.unique_users),
      up: true, icon: Users, color: "text-chart-2",
      note: identifiedShare === null ? "No sessions to identify" : percentage(identifiedShare) + " of sessions identified",
      definition: "Distinct recorded user IDs, using email when a user ID is unavailable." },
    { title: "Sessions with errors", value: percentage(errorRate), unit: " pt",
      delta: change(errorRate, share(previous.error_sessions, previous.sessions), "points"), up: false,
      note: integer.format(current.error_sessions) + " affected " + (current.error_sessions === 1 ? "session" : "sessions"),
      icon: Bug, color: "text-destructive" },
    { title: "Failed requests", value: integer.format(current.failed_requests), delta: change(current.failed_requests, previous.failed_requests),
      up: false, icon: CloudOff, color: "text-warning",
      note: failureRate === null ? "No requests recorded" : percentage(failureRate) + " of requests" },
    { title: "Median session", value: current.sessions ? duration(current.median_duration_ms) : "—",
      delta: change(current.sessions ? current.median_duration_ms : null, previous.sessions ? previous.median_duration_ms : null),
      icon: Clock3, color: "text-chart-4",
      note: current.sessions ? pagesPerSession(current.pageviews / current.sessions) : "No sessions yet" },
  ];

  return (
    <Card className="gap-0 py-0">
      <section className="grid grid-cols-2 gap-px bg-foreground/7 lg:grid-cols-5" aria-label="Overview metrics">
        {stats.map(({ title, value, delta, unit = "%", up, note, definition, icon: Icon, color }) => (
          <div key={title} className="grid min-w-0 content-start gap-0.5 bg-surface px-5 pt-3.5 pb-4 last:col-span-2 lg:last:col-span-1">
            <h2 title={definition} className="flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground">
              <Icon className={cn("size-4 shrink-0", color)} aria-hidden />{title}
            </h2>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xl leading-tight font-semibold tracking-[-0.02em] tabular-nums">
              {value}
              {baseline && delta !== null && <Trend delta={delta} unit={unit} favorable={up} />}
            </p>
            <p className="text-xs text-muted-foreground">{note}</p>
          </div>
        ))}
      </section>
    </Card>
  );
}

function PanelHeader({ title, description }: { title: string; description: string }) {
  return (
    <CardHeader className="gap-0.5">
      <CardTitle className="font-semibold"><h2>{title}</h2></CardTitle>
      <CardDescription className="text-[13px]">{description}</CardDescription>
    </CardHeader>
  );
}

function Meter({ width, className }: { width: string; className?: string }) {
  return (
    <span className="col-span-2 h-[5px] overflow-hidden rounded-full bg-surface-high" aria-hidden>
      <span className={cn("block h-full rounded-full bg-chart-1", className)} style={{ width }} />
    </span>
  );
}

function Rankings({ entries, errors = false }: { entries: { label: string; value: number; href?: string }[]; errors?: boolean }) {
  const top = entries[0]?.value ?? 0;
  return (
    <ul className="grid content-start gap-3">
      {entries.map(({ label, value, href }) => (
        <li key={label} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5">
          {href ? (
            <Link to={href} className="truncate rounded-item font-mono text-xs hover:text-primary hover:underline" title={label}>{label}</Link>
          ) : <span className="truncate font-mono text-xs" title={label}>{label}</span>}
          <span className="text-[12.5px] font-semibold tabular-nums">{integer.format(value)}</span>
          <Meter width={percentage(share(value, top))} className={errors ? "bg-destructive" : undefined} />
        </li>
      ))}
    </ul>
  );
}

/** A one-row card for a panel that has nothing to break down. */
export function SlimNote({ heading, icon, children, note }: { heading: string; icon: ReactNode; children: ReactNode; note: string }) {
  return (
    <Card className="flex-row flex-wrap items-center gap-x-2.5 gap-y-0.5 py-3 pr-4 pl-[18px] [&_svg]:size-[18px] [&_svg]:shrink-0">
      <h2 className="sr-only">{heading}</h2>
      {icon}
      <span>{children}</span>
      <span className="text-[12.5px] text-muted-foreground">{note}</span>
    </Card>
  );
}

export function TopErrors({ errors, affected, filters, days }: {
  errors: Overview["top_errors"];
  affected: number;
  filters: SessionFilters;
  days: number;
}) {
  if (!errors.length) {
    return (
      <SlimNote heading="Top errors" icon={<CircleCheck className="text-success" aria-hidden />} note={"in the last " + periodName(days)}>
        No console errors
      </SlimNote>
    );
  }
  return (
    <Card className="min-w-0 gap-3 pb-0">
      <PanelHeader title="Top errors" description="By affected sessions" />
      <CardContent className="flex-1">
        <Rankings errors entries={errors.map(({ message, sessions }) => ({
          label: message,
          value: sessions,
          href: message && textEncoder.encode(message).length <= 512
            ? sessionListHref({ ...filters, log: message, errors: "true" }) : undefined,
        }))} />
      </CardContent>
      <div className="flex flex-wrap items-center gap-2 border-t border-foreground/7 py-2.5 pr-3.5 pl-5 text-[13px] text-muted-foreground">
        <span>{integer.format(affected)} {affected === 1 ? "session" : "sessions"} had errors</span>
        <Link to={sessionListHref({ ...filters, errors: "true" })}
          className="ml-auto inline-flex items-center gap-0.5 rounded-item font-medium text-primary hover:underline">
          Open sessions<ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </Card>
  );
}

export function VisitedPages({ pages }: { pages: Overview["pages"] }) {
  return (
    <Card className="min-w-0 gap-3">
      <PanelHeader title="Most visited pages" description="Page views" />
      <CardContent>
        {pages.length
          ? <Rankings entries={pages.map(({ url, views }) => ({ label: url, value: views }))} />
          : <p className="py-4 text-sm text-muted-foreground">No page views in this period.</p>}
      </CardContent>
    </Card>
  );
}

export function BrowserShare({ browsers }: { browsers: Overview["browsers"] }) {
  if (browsers.length < 2) {
    const [only] = browsers;
    return (
      <SlimNote heading="Browsers" icon={<Globe className="text-muted-foreground" aria-hidden />}
        note={only ? "one browser, so no breakdown" : "no sessions in this period"}>
        {!only ? "No browser data" : only.sessions === 1 ? "The only session used " + only.browser
          : "All " + integer.format(only.sessions) + " sessions used " + only.browser}
      </SlimNote>
    );
  }
  const known = browsers.slice(0, browsers.length > 5 ? 4 : 5);
  const remainder = browsers.slice(known.length).reduce((sum, browser) => sum + browser.sessions, 0);
  const groups = remainder ? [...known, { browser: "Other browsers", sessions: remainder }] : known;
  const total = groups.reduce((sum, browser) => sum + browser.sessions, 0);

  return (
    <Card className="min-w-0 gap-3">
      <PanelHeader title="Browsers" description="Share of sessions" />
      <CardContent>
        <ul className="grid gap-3">
          {groups.map(({ browser, sessions }) => {
            const rate = percentage(share(sessions, total));
            return (
              <li key={browser} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 text-[13px]">
                <span className="truncate" title={browser}>{browser}</span>
                <span className="text-[12.5px] font-semibold tabular-nums">
                  {rate}<small className="ml-1.5 text-xs font-normal text-muted-foreground">{integer.format(sessions)}</small>
                </span>
                <Meter width={rate} />
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

export function StorageBreakdown({ storage }: { storage: Storage }) {
  const total = storage.screen_bytes + storage.index_bytes;
  const screenShare = share(storage.screen_bytes, total) ?? 0;
  const facts: [string, string, string?][] = [
    ["Screen data", formatBytes(storage.screen_bytes), "bg-chart-1"],
    ["Search index", formatBytes(storage.index_bytes), "bg-chart-2"],
    ["Avg. per session", storage.retained_sessions ? formatBytes(Math.round(storage.screen_bytes / storage.retained_sessions)) : "—"],
    ["Oldest session", storage.oldest_started_at ? retainedDate.format(storage.oldest_started_at) : "—"],
  ];

  return (
    <Card className="@container min-w-0 gap-3">
      <PanelHeader title="Storage" description="All projects · recordings and index" />
      <CardContent className="grid gap-3">
        <p className="text-2xl leading-tight font-semibold tracking-[-0.02em] tabular-nums">
          {formatBytes(total)}<small className="ml-1.5 text-[12.5px] font-normal tracking-normal text-muted-foreground">retained</small>
        </p>
        <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface-high" aria-hidden>
          {total > 0 && <>
            <span className="bg-chart-1" style={{ width: screenShare + "%" }} />
            <span className="flex-1 bg-chart-2" />
          </>}
        </div>
        <dl className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
          {facts.map(([label, value, swatch]) => (
            <div key={label} className="rounded-menu bg-surface-box px-3 py-2">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {swatch && <span className={cn("size-2 shrink-0 rounded-xs", swatch)} aria-hidden />}{label}
              </dt>
              <dd className="mt-px font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function pagesPerSession(pages: number) {
  const value = decimal.format(pages);
  return value + (value === "1" ? " page" : " pages") + " per session";
}
