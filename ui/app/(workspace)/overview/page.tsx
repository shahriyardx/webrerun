import { Link, useSearchParams } from "react-router";
import { ArrowRight, Bug, CloudOff, Code2, Film, MousePointerClick, MousePointer2 } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/page-state";
import { cn } from "@/lib/utils";
import type { SessionFilters } from "@/lib/filters";
import { useApi } from "@/lib/use-api";
import { useWorkspace } from "../workspace";
import { SessionTable } from "../sessions/session-table";
import { ActivityChart } from "./activity-chart";
import {
  BrowserShare, hasBaseline, type Overview, OverviewStats, periodName, sessionListHref, StorageBreakdown, TopErrors, VisitedPages,
} from "./panels";

const ranges = [{ days: 1, label: "24h" }, { days: 7, label: "7d" }, { days: 30, label: "30d" }];
const dates = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const numbers = new Intl.NumberFormat("en");

function overviewQuery(project: string, days: number) {
  return new URLSearchParams({ project, days: String(days) }).toString();
}

function comparisonNote(overview: Overview, days: number) {
  if (hasBaseline(overview)) return "Compared with the previous " + periodName(days);
  if (overview.comparison_available) return "No earlier data to compare with yet";
  return "Retention is too short to compare with the previous " + periodName(days);
}

export default function OverviewPage() {
  const [params] = useSearchParams();
  const { user, projects } = useWorkspace();
  const owner = user.role === "owner";
  const canInstall = owner || user.role === "admin";
  const project = projects.find((candidate) => candidate.id === params.get("project")) ?? projects[0];
  const days = ranges.find((range) => String(range.days) === params.get("days"))?.days ?? 7;
  const { data: overview, error: failed, loading } = useApi<Overview>(project ? "/api/overview?" + overviewQuery(project.id, days) : null);
  const error = failed?.message;

  return (
    <div className="grid gap-4">
      <header className="mb-0.5 flex flex-wrap items-end justify-between gap-3">
        <div className="page-heading">
          <h1>Overview</h1>
          {overview ? (
            <p>{dates.formatRange(overview.from, overview.to)} · UTC · {comparisonNote(overview, days)}</p>
          ) : <p>Recording activity, errors, and browser analytics.</p>}
        </div>
        {project && (
          <div className="flex flex-wrap items-center gap-2">
            <nav aria-label="Reporting period" className="tabs-pill">
              {ranges.map((range) => (
                <Link key={range.days} to={"/?" + overviewQuery(project.id, range.days)}
                  aria-current={range.days === days ? "page" : undefined} className="tabs-pill-item">
                  {range.label}
                </Link>
              ))}
            </nav>
            {canInstall && (
              <Button asChild>
                <Link to="/projects"><Code2 data-icon="inline-start" />Install recorder</Link>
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
          {owner && <Button asChild className="mt-2"><Link to="/projects">Create a project <ArrowRight data-icon="inline-end" /></Link></Button>}
        </section>
      )}

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      {loading && <Loading shape="dashboard" />}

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
  const quietErrors = !overview.top_errors.length;
  const quietBrowsers = overview.browsers.length < 2;
  const cards = Number(!quietBrowsers) + 1 + Number(Boolean(storage));
  const errors = <TopErrors errors={overview.top_errors} affected={overview.current.error_sessions} filters={filters} days={days} />;

  return (
    <>
      <OverviewStats overview={overview} days={days} />
      <div className={cn("grid gap-4", !quietErrors && "xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]")}>
        <ActivityChart data={overview.hourly} daily={days !== 1} />
        {!quietErrors && errors}
      </div>
      {(quietErrors || quietBrowsers) && (
        <div className={cn("grid gap-4", quietErrors && quietBrowsers && "md:grid-cols-2")}>
          {quietErrors && errors}
          {quietBrowsers && <BrowserShare browsers={overview.browsers} />}
        </div>
      )}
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
            <div className="flex flex-wrap items-center gap-2 max-sm:-mx-5 max-sm:w-[calc(100%+2.5rem)] max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-5 max-sm:[scrollbar-width:none]" aria-label="Explore sessions">
              <Button asChild variant="outline" size="sm"><Link to={sessionListHref({ ...filters, rage_clicks: "true" })}><MousePointerClick data-icon="inline-start" />Rage clicks</Link></Button>
              <Button asChild variant="outline" size="sm"><Link to={sessionListHref({ ...filters, dead_clicks: "true" })}><MousePointer2 data-icon="inline-start" />Dead clicks</Link></Button>
              <Button asChild variant="outline" size="sm"><Link to={sessionListHref({ ...filters, errors: "true" })}><Bug data-icon="inline-start" />Has errors</Link></Button>
              <Button asChild variant="outline" size="sm"><Link to={sessionListHref({ ...filters, failed: "true" })}><CloudOff data-icon="inline-start" />Failed requests</Link></Button>
            </div>
          </div>
        }
      />
      <div className={cn("grid gap-4", cards > 1 && "md:grid-cols-2", cards > 2 && "xl:grid-cols-3")}>
        {!quietBrowsers && <BrowserShare browsers={overview.browsers} />}
        <VisitedPages pages={overview.pages} />
        {storage && <StorageBreakdown storage={storage} />}
      </div>
    </>
  );
}
