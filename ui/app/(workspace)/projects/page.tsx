import { Navigate } from "react-router";

import { Loading, PageError } from "@/components/page-state";
import type { Meta } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { UserDeleteForm } from "../admin/forms";
import { ProjectsPanel, type ProjectStats } from "../admin/projects";
import { useWorkspace } from "../workspace";

export default function ProjectsPage() {
  const { user } = useWorkspace();
  if (user.role !== "owner" && user.role !== "admin") return <Navigate to="/sessions" replace />;
  return <Projects owner={user.role === "owner"} />;
}

function Projects({ owner }: { owner: boolean }) {
  const { projects } = useWorkspace();
  const stats = useApi<{ projects: { project_id: string; sessions: number; bytes: number }[] }>(owner ? "/api/stats" : null);
  const meta = useApi<Meta>("/api/meta");
  const failed = stats.error ?? meta.error;
  if (failed) return <PageError message={failed.message} />;
  if (!meta.data || stats.loading) return <Loading shape="form" />;
  const perProject: ProjectStats | undefined = stats.data ? Object.fromEntries(stats.data.projects.map(({ project_id, ...row }) => [project_id, row])) : undefined;

  return (
    <ProjectsPanel projects={projects} owner={owner} stats={perProject} ingest={meta.data.ingest_url}>
      {/* Owners find this under Administration → Workspace settings; admins have no such page, so it sits in the Danger zone. */}
      {!owner && <UserDeleteForm zone projects={projects.map(({ id, name }) => ({ id, name }))} />}
    </ProjectsPanel>
  );
}
