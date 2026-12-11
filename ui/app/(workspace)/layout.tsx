import { Suspense } from "react";
import { Outlet } from "react-router";

import { Loading, PageError } from "@/components/page-state";
import type { CurrentUser, Project, Settings } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { WorkspaceContext } from "./workspace";
import { WorkspaceNav } from "./workspace-nav";

/** Signed-in pages. A 401 from any of these requests sends the browser to /login (lib/http.ts). */
export default function WorkspaceLayout() {
  const me = useApi<CurrentUser>("/api/me");
  const projects = useApi<Project[]>("/api/projects");
  const settings = useApi<Settings>(me.data?.role === "owner" ? "/api/settings" : null);
  const error = me.error ?? projects.error;
  if (error) return <main className="grid min-h-dvh place-items-center p-6"><PageError message={error.message} /></main>;
  if (!me.data || !projects.data) return <Loading shape="app" />;
  const user = me.data;

  return (
    <WorkspaceContext value={{ user, projects: projects.data, settings: settings.data }}>
      <div className="workspace-shell">
        <WorkspaceNav
          projects={projects.data.map(({ id, name }) => ({ id, name }))}
          email={user.traits.email}
          role={user.role}
          retentionDays={settings.data?.retention_days}
        />
        <main id="workspace-content" className="workspace-content" tabIndex={-1}>
          <Suspense fallback={<Loading />}><Outlet /></Suspense>
        </main>
      </div>
    </WorkspaceContext>
  );
}
