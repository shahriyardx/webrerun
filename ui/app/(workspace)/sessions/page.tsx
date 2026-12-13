import { Link, useSearchParams } from "react-router";
import { ArrowRight, Film } from "lucide-react";

import { Loading } from "@/components/page-state";
import { Button } from "@/components/ui/button";
import { sessionFilters, sessionQuery } from "@/lib/filters";
import type { SessionPage } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { useWorkspace } from "../workspace";
import { Filters } from "./filters";
import { SessionTable } from "./session-table";
import { SavedSearches, type SavedSearch } from "./saved-searches";

export default function SessionsPage() {
  const [params] = useSearchParams();
  const { user, projects } = useWorkspace();
  const filters = sessionFilters(Object.fromEntries(params));
  filters.project = projects.find((p) => p.id === filters.project)?.id ?? projects[0]?.id;
  const query = sessionQuery(filters);
  const canCreateProject = !projects.length && user.role === "owner";
  const sessions = useApi<SessionPage>(filters.project ? "/api/sessions?" + query : null);
  const saved = useApi<SavedSearch[]>(filters.project ? "/api/saved-searches/" + filters.project : null);
  const initial = sessions.data ?? { sessions: [], cursor: "" };
  return (
    <div className="flex flex-col">
      <div className="mt-2 mb-5">
        <h1 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">Sessions</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">Find and replay recordings by user, page, or browser activity.</p>
      </div>
      {projects.length ? (
        <>
          <Filters key={"filters:" + query} filters={filters}>
            {filters.project && <SavedSearches key={query} project={filters.project} query={query} searches={saved.data ?? []} />}
          </Filters>
          {sessions.error ? <p role="alert" className="rounded-card bg-destructive/10 p-4 text-sm text-destructive">{sessions.error.message}</p> :
            sessions.loading ? <Loading shape="rows" /> :
            <div><SessionTable key={"recordings:" + query} initial={initial} filters={filters} /></div>}
        </>
      ) : (
        <section className="empty-state">
          <Film className="mb-2 size-8 text-primary" aria-hidden />
          <h2>{canCreateProject ? "No projects yet" : "No projects assigned"}</h2>
          <p>{canCreateProject ? "Create a project to get a recorder snippet for your website." :
            "An owner can grant you access to a recording project."}</p>
          {canCreateProject && <Button asChild className="mt-2"><Link to="/projects">Create a project <ArrowRight data-icon="inline-end" /></Link></Button>}
        </section>
      )}
    </div>
  );
}
