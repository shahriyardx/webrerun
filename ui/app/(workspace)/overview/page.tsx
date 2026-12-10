import Link from "next/link";
import { ArrowRight, Bug, CloudOff, Code2, Film, MousePointerClick, MousePointer2 } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { SessionFilters } from "@/lib/filters";
import type { CurrentUser, Project } from "@/lib/models";
import { SessionTable } from "../sessions/session-table";
import { ActivityChart } from "./activity-chart";
import { BrowserShare, type Overview, OverviewStats, sessionListHref, StorageBreakdown, TopErrors, VisitedPages } from "./panels";

const ranges = [{ days: 1, label: "24h" }, { days: 7, label: "7d" }, { days: 30, label: "30d" }];
const dates = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const numbers = new Intl.NumberFormat("en");

function overviewQuery(project: string, days: number) {
  return new URLSearchParams({ project, days: String(days) }).toString();
}

export default async function OverviewPage({ searchParams }: PageProps<"/overview">) {
  const [params, projects, user] = await Promise.all([
    searchParams,
    api<Pick<Project, "id">[]>("/api/projects"),
    api<Pick<CurrentUser, "role">>("/api/me"),
  ]);
  const owner = user.role === "owner";
  const canInstall = owner || user.role === "admin";
  const project = projects.find((candidate) => candidate.id === params.project) ?? projects[0];
  const days = ranges.find((range) => String(range.days) === params.days)?.days ?? 7;
  let overview: Overview | undefined;
  let error: string | undefined;

  if (project) {
    try {
      overview = await api<Overview>("/api/overview?" + overviewQuery(project.id, days));
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      error = cause.message;
    }
  }

  return (
    <div className="grid gap-4">
      <header className="mb-0.5 flex flex-wrap items-end justify-between gap-3">
        <div className="page-heading">
          <h1>Overview</h1>
          {overview ? (
            <p>{dates.formatRange(overview.from, overview.to)} · UTC{overview.comparison_available && " · Compared with the previous " + (days === 1 ? "24 hours" : days + " days")}</p>
          ) : <p>Recording activity, errors, and browser analytics.</p>}
        </div>
        {project && (
          <div className="flex flex-wrap items-center gap-2">
            <nav aria-label="Reporting period" className="tabs-pill">
              {ranges.map((range) => (
                <Link key={range.days} href={"/overview?" + overviewQuery(project.id, range.days)}
                  aria-current={range.days === days ? "page" : undefined} className="tabs-pill-item">
                  {range.label}
                </Link>
              ))}
            </nav>
            {canInstall && (
              <Button asChild>
                <Link href="/admin#projects"><Code2 data-icon="inline-start" />Install recorder</Link>
              </Button>
            )}
          </div>
        )}
      </header>

      {!project && (
        <section className="empty-state">
          <Film className="mb-2 size-8 text-primary" aria-hidden />
          <h2>{owner ? "No projects yet" : "No projects assigned"}</h2>
          <p>{owner ? "Create a project and install its recorder snippet to see recording activity here." :
            "Ask the workspace owner to assign you a project."}</p>
          {owner && <Button asChild className="mt-2"><Link href="/admin#projects">Create a project <ArrowRight data-icon="inline-end" /></Link></Button>}
        </section>
      )}

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      {project && overview && <Dashboard overview={overview} project={project.id} days={days} owner={owner} />}
    </div>
  );
}

function Dashboard({ overview, project, days, owner }: { overview: Overview; project: string; days: number; owner: boolean }) {
  const storage = owner ? overview.storage : undefined;
  const filters: SessionFilters = {
    project,
    from: new Date(overview.from).toISOString().slice(0, 10),
    to: new Date(overview.to - 1).toISOString().slice(0, 10),
  };

  return (
    <>
      <p className={cn("inline-flex w-fit items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold",
        overview.live_sessions ? "bg-success-soft text-success" : "bg-muted text-muted-foreground")}>
        <span className={cn("size-2 rounded-full", overview.live_sessions ? "animate-pulse bg-success" : "bg-muted-foreground/40")} aria-hidden />
        {numbers.format(overview.live_sessions)} live {overview.live_sessions === 1 ? "session" : "sessions"} started in this period
      </p>
      <OverviewStats overview={overview} days={days} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
        <ActivityChart data={overview.hourly} dailyLabels={days !== 1} />
        <TopErrors errors={overview.top_errors} filters={filters} />
      </div>
      <SessionTable
        key={project + "/" + days}
        initial={{ sessions: overview.recent, cursor: "" }}
        filters={filters}
        preview
        header={
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
            <div className="grid gap-0.5">
              <h2 className="text-base font-semibold">Recent sessions</h2>
              <p className="text-[13px] text-muted-foreground">{numbers.format(overview.current.sessions)} in range · click a row to watch it</p>
            </div>
            <div className="flex flex-wrap items-center gap-2" aria-label="Explore sessions">
              <Button asChild variant="outline" size="sm"><Link href={sessionListHref({ ...filters, rage_clicks: "true" })}><MousePointerClick data-icon="inline-start" />Rage clicks</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={sessionListHref({ ...filters, dead_clicks: "true" })}><MousePointer2 data-icon="inline-start" />Dead clicks</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={sessionListHref({ ...filters, errors: "true" })}><Bug data-icon="inline-start" />Has errors</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={sessionListHref({ ...filters, failed: "true" })}><CloudOff data-icon="inline-start" />Failed requests</Link></Button>
            </div>
          </div>
        }
      />
      <div className={cn("grid gap-4 md:grid-cols-2", storage && "xl:grid-cols-3")}>
        <BrowserShare browsers={overview.browsers} />
        <VisitedPages pages={overview.pages} />
        {storage && <StorageBreakdown storage={storage} />}
      </div>
    </>
  );
}
