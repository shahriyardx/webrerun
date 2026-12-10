import Link from "next/link";
import { ArrowRight, Film } from "lucide-react";

import { Button } from "@/components/ui/button";
import { api, ApiError, currentUser } from "@/lib/api";
import { sessionFilters, sessionQuery } from "@/lib/filters";
import type { Project, SessionPage } from "@/lib/models";
import { Filters } from "./filters";
import { LiveBadge, SessionTable } from "./session-table";
import { SavedSearches, type SavedSearch } from "./saved-searches";

export default async function SessionsPage({ searchParams }: PageProps<"/sessions">) {
  const [params, projects] = await Promise.all([searchParams, api<Project[]>("/api/projects")]);
  const filters = sessionFilters(params);
  filters.project = projects.find((p) => p.id === filters.project)?.id ?? projects[0]?.id;
  const query = sessionQuery(filters);
  const canCreateProject = !projects.length && (await currentUser()).role === "owner";
  let initial: SessionPage = { sessions: [], cursor: "" };
  let error = "";
  const saved = filters.project ? api<SavedSearch[]>("/api/saved-searches/" + filters.project) : Promise.resolve([]);
  if (filters.project) {
    try {
      initial = await api<SessionPage>("/api/sessions?" + query);
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      error = cause.message;
    }
  }
  const live = initial.sessions.filter((session) => session.live).length;
  const range = filters.from || filters.to ? (filters.from ?? "…") + " – " + (filters.to ?? "today") + " UTC" : "Last 7 days";
  return (
    <div className="flex flex-col">
      <div className="mb-5 flex flex-wrap items-end gap-x-4 gap-y-3">
        <div>
          <h1 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">Sessions</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">Find and replay recordings by user, page, or browser activity.</p>
        </div>
        {filters.project && <div className="ml-auto"><SavedSearches key={query} project={filters.project} query={query} searches={await saved} /></div>}
      </div>
      {projects.length ? (
        <>
          <Filters key={"filters:" + query} filters={filters} projects={projects} />
          {error ? <p role="alert" className="mt-4 rounded-2xl bg-destructive/10 p-4 text-sm text-destructive">{error}</p> :
            <div className="mt-4"><SessionTable key={"recordings:" + query} initial={initial} filters={filters} header={
              <header className="flex flex-wrap items-center gap-3 px-[22px] pt-5 pb-4">
                <h2 className="flex items-baseline gap-2.5 text-base font-semibold tracking-[-0.01em]">
                  Recordings <small className="text-[12.5px] font-medium text-muted-foreground">{range} · newest first</small>
                </h2>
                {live > 0 && <span className="ml-auto"><LiveBadge>{live} live</LiveBadge></span>}
              </header>
            } /></div>}
        </>
      ) : (
        <section className="empty-state">
          <Film className="mb-2 size-8 text-primary" aria-hidden />
          <h2>{canCreateProject ? "No projects yet" : "No projects assigned"}</h2>
          <p>{canCreateProject ? "Create a project to get a recorder snippet for your website." :
            "An owner can grant you access to a recording project."}</p>
          {canCreateProject && <Button asChild className="mt-2"><Link href="/admin#projects">Create a project <ArrowRight data-icon="inline-end" /></Link></Button>}
        </section>
      )}
    </div>
  );
}
