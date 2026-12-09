import { Database, Film, FolderOpen } from "lucide-react";

import { RecordingChart } from "@/components/application/dashboard/recording-chart";
import { StatCards } from "@/components/application/dashboard/stat-cards";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { appOrigin } from "@/lib/auth";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatBytes } from "@/lib/format";
import type { Admin, Project, Settings } from "@/lib/models";
import { identifySnippet, recorderSnippet } from "./form-data";
import { AdminForm, CopySnippet, ProjectForm, RemoveButton, SettingsForm, UserDeleteForm } from "./forms";

type Stats = {
  projects: { project_id: string; sessions: number; bytes: number }[];
  daily: { day: string; sessions: number }[];
};

function AdminCard({ id, title, description, children, className }: {
  id?: string; title: string; description?: string; children: React.ReactNode; className?: string;
}) {
  return (
    <Card id={id} className={className ?? "shadow-xs"}>
      <CardHeader>
        <CardTitle><h2 className="text-lg font-semibold tracking-tight">{title}</h2></CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export default async function AdminPage() {
  const [stats, settings, projects, admins] = await Promise.all([
    api<Stats>("/api/stats"),
    api<Settings>("/api/settings"),
    api<Project[]>("/api/projects"),
    api<Admin[]>("/api/admins"),
  ]);
  const perProject = new Map(stats.projects.map((project) => [project.project_id, project]));
  const perDay = new Map(stats.daily.map((day) => [day.day, day.sessions]));
  const now = new Date();
  const label = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
  const daily = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(now.getTime() - (6 - index) * 86_400_000);
    return { label: label.format(day), sessions: perDay.get(day.toISOString().slice(0, 10)) ?? 0 };
  });
  const host = new URL(appOrigin()).hostname;
  const warnProxy = process.env.WR_TRUST_PROXY !== "true" && !["localhost", "127.0.0.1", "[::1]"].includes(host);
  const publicIngest = process.env.WR_PUBLIC_INGEST_URL ?? "http://localhost:8080";

  return (
    <div className="grid gap-5">
      <div className="page-heading">
        <h1>Administration</h1>
        <p>Manage projects, recording limits, access, and retained data.</p>
      </div>
      {warnProxy && (
        <Alert variant="destructive">
          <AlertDescription>Public sign-in shares one request limit. Set WR_TRUST_PROXY=true after configuring the reverse proxy to forward the client IP.</AlertDescription>
        </Alert>
      )}
      <StatCards stats={[
        { icon: Film, label: "Recorded sessions", value: stats.projects.reduce((sum, row) => sum + row.sessions, 0).toLocaleString("en") },
        { icon: Database, label: "Recording storage", value: formatBytes(stats.projects.reduce((sum, row) => sum + row.bytes, 0)) },
        { icon: FolderOpen, label: "Projects", value: projects.length.toLocaleString("en") },
      ]} />
      <RecordingChart data={daily} />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-5">
          <AdminCard id="projects" title="Projects" description="Each project has its own recorder key and allowed websites.">
            <div className="grid gap-3">
              {projects.map((project) => {
                const projectStats = perProject.get(project.id);
                return (
                  <details key={project.id} className="rounded-lg border">
                    <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-semibold">
                      {project.name}
                      <span className="ml-2 font-normal text-muted-foreground">{(projectStats?.sessions ?? 0).toLocaleString("en")} sessions · {formatBytes(projectStats?.bytes ?? 0)}</span>
                    </summary>
                    <div className="grid gap-5 border-t p-4">
                      <ProjectForm key={JSON.stringify(project)} project={project} />
                      <CopySnippet name="Recorder snippet" code={recorderSnippet(publicIngest, project.key)} />
                      <CopySnippet name="Identify snippet" code={identifySnippet} />
                      <RemoveButton kind="project" id={project.id} />
                    </div>
                  </details>
                );
              })}
              <details className="rounded-lg border bg-muted/40" open={projects.length ? undefined : true}>
                <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-semibold">New project</summary>
                <div className="border-t p-4"><ProjectForm /></div>
              </details>
            </div>
          </AdminCard>
          <AdminCard title="Delete a user’s recordings" description="Only ended sessions are deleted. Live sessions are listed separately.">
            <UserDeleteForm projects={projects} />
          </AdminCard>
        </div>

        <div className="grid min-w-0 gap-5">
          <AdminCard title="Recording settings" description="These limits apply to all projects.">
            <SettingsForm key={JSON.stringify(settings)} settings={settings} />
          </AdminCard>
          <AdminCard title="Administrators" description="Administrators can replay sessions and change this installation.">
            <ul className="mb-4 divide-y">
              {admins.map((admin) => <li key={admin.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0">
                <span className="break-all text-sm font-semibold">{admin.traits.email}</span><RemoveButton kind="administrator" id={admin.id} />
              </li>)}
            </ul>
            <AdminForm />
          </AdminCard>
        </div>
      </div>
    </div>
  );
}
