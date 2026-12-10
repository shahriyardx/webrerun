import { redirect } from "next/navigation";

import { api, currentUser } from "@/lib/api";
import type { Project } from "@/lib/models";
import { UserDeleteForm } from "../admin/forms";
import { ProjectsPanel, type ProjectStats } from "../admin/projects";

export default async function ProjectsPage() {
  const user = await currentUser();
  if (user.role !== "owner" && user.role !== "admin") redirect("/sessions");
  const owner = user.role === "owner";
  const [projects, stats] = await Promise.all([
    api<Project[]>("/api/projects"),
    owner ? api<{ projects: { project_id: string; sessions: number; bytes: number }[] }>("/api/stats") : null,
  ]);
  const perProject: ProjectStats | undefined = stats ? Object.fromEntries(stats.projects.map(({ project_id, ...row }) => [project_id, row])) : undefined;
  const ingest = process.env.WR_PUBLIC_INGEST_URL ?? "http://localhost:8080";

  return (
    <ProjectsPanel projects={projects} owner={owner} stats={perProject} ingest={ingest}>
      {/* Owners find this under Administration → Workspace settings; admins have no such page. */}
      {!owner && <UserDeleteForm projects={projects.map(({ id, name }) => ({ id, name }))} />}
    </ProjectsPanel>
  );
}
