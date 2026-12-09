import Link from "next/link";
import { ArrowRight, Film } from "lucide-react";

import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { sessionFilters, sessionQuery } from "@/lib/filters";
import type { Project, SessionPage } from "@/lib/models";
import { Filters } from "./filters";
import { SessionTable } from "./session-table";

export default async function SessionsPage({ searchParams }: PageProps<"/sessions">) {
  const [params, projects] = await Promise.all([searchParams, api<Project[]>("/api/projects")]);
  const filters = sessionFilters(params);
  filters.project = projects.find((p) => p.id === filters.project)?.id ?? projects[0]?.id;
  const query = sessionQuery(filters);
  let initial: SessionPage = { sessions: [], cursor: "" };
  let error = "";
  if (filters.project) {
    try {
      initial = await api<SessionPage>("/api/sessions?" + query);
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      error = cause.message;
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <div className="page-heading">
        <h1>Sessions</h1>
        <p>Find a recording by user, page, or browser activity. The default view covers the last 7 days.</p>
      </div>
      {projects.length ? (
        <>
          <Filters key={query} filters={filters} projects={projects} />
          {error ? <p role="alert" className="rounded-lg border border-destructive/25 bg-card p-4 text-sm text-destructive">{error}</p> :
            <SessionTable key={query} initial={initial} filters={filters} />}
        </>
      ) : (
        <section className="empty-state">
          <Film className="mb-2 size-8 text-primary" aria-hidden />
          <h2>No projects yet</h2>
          <p>Create a project to get a recorder snippet for your website.</p>
          <Button asChild className="mt-2"><Link href="/admin#projects">Create a project <ArrowRight data-icon="inline-end" /></Link></Button>
        </section>
      )}
    </div>
  );
}
