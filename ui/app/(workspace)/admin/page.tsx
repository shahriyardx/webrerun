import { Database, FolderOpen, SquarePlay, TriangleAlert } from "lucide-react";
import { redirect } from "next/navigation";

import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { api, currentUser } from "@/lib/api";
import { appOrigin } from "@/lib/auth";
import { formatBytes } from "@/lib/format";
import type { Member, Project, Settings } from "@/lib/models";
import { AddMemberForm, MembersPanel, SettingsForm, UserDeleteForm } from "./forms";
import { ProjectsPanel, type ProjectStats } from "./projects";
import { AdminTabs } from "./tabs";

type Stats = {
  projects: { project_id: string; sessions: number; bytes: number }[];
  daily: { day: string; sessions: number }[];
};

function Stat({ icon, tone, label, value, unit, children }: {
  icon: React.ReactNode; tone: TileTone; label: string; value: string; unit?: string; children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3.5 rounded-2xl bg-surface px-5 py-4 shadow-(--hairline) animate-in fade-in-0 slide-in-from-bottom-1.5 duration-500">
      <IconTile tone={tone} size="md" className="rounded-[12px] [&_svg]:size-[19px]">{icon}</IconTile>
      <div>
        <div className="text-[13px] font-medium text-muted-foreground">{label}</div>
        <div className="text-[26px] leading-[1.15] font-semibold tracking-[-0.03em] tabular-nums">
          {value}{unit && <small className="ml-1 text-[15px] font-medium tracking-normal text-muted-foreground">{unit}</small>}
        </div>
      </div>
      {children}
    </div>
  );
}

function StatsRow({ stats, projectCount }: { stats: Stats; projectCount: number }) {
  const perDay = new Map(stats.daily.map((day) => [day.day, day.sessions]));
  const now = new Date().getTime();
  const dayName = new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const letter = new Intl.DateTimeFormat("en", { weekday: "narrow", timeZone: "UTC" });
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(now - (6 - index) * 86_400_000);
    return { day, sessions: perDay.get(day.toISOString().slice(0, 10)) ?? 0 };
  });
  const peak = Math.max(1, ...days.map((day) => day.sessions));
  const [storage, storageUnit] = formatBytes(stats.projects.reduce((sum, row) => sum + row.bytes, 0)).split(" ");
  const columns = "grid grid-cols-[repeat(7,12px)] gap-1.5";

  return (
    <section aria-label="Workspace totals" className="mb-[22px] grid gap-4 lg:grid-cols-[1.5fr_1fr_1fr]">
      <Stat icon={<SquarePlay />} tone="primary" label="Recorded sessions" value={stats.projects.reduce((sum, row) => sum + row.sessions, 0).toLocaleString("en")}>
        <div className="ml-auto" title="Sessions per day, last 7 days">
          <div className={columns + " h-[46px] items-end"}>
            {days.map(({ day, sessions }, index) => (
              <i key={index} title={dayName.format(day) + ": " + sessions.toLocaleString("en") + " sessions"}
                className={"block min-h-[3px] rounded-[4px_4px_2px_2px] " + (index === 6 ? "bg-chart-1" : "bg-chart-1/30")}
                style={{ height: (sessions / peak) * 100 + "%" }} />
            ))}
          </div>
          <div className={columns + " mt-1 text-center font-mono text-[10px] text-muted-foreground"}>
            {days.map(({ day }, index) => <span key={index}>{letter.format(day)}</span>)}
          </div>
        </div>
      </Stat>
      <Stat icon={<Database />} tone="violet" label="Recording storage" value={storage} unit={storageUnit} />
      <Stat icon={<FolderOpen />} tone="amber" label="Projects" value={projectCount.toLocaleString("en")} />
    </section>
  );
}

export default async function AdminPage() {
  const user = await currentUser();
  if (user.role !== "owner" && user.role !== "admin") redirect("/sessions");
  const owner = user.role === "owner";
  const [projects, stats, settings, members] = await Promise.all([
    api<Project[]>("/api/projects"),
    owner ? api<Stats>("/api/stats") : null,
    owner ? api<Settings>("/api/settings") : null,
    owner ? api<Member[]>("/api/admins") : null,
  ]);
  const projectOptions = projects.map(({ id, name }) => ({ id, name }));
  const perProject: ProjectStats | undefined = stats ? Object.fromEntries(stats.projects.map(({ project_id, ...row }) => [project_id, row])) : undefined;
  const host = new URL(appOrigin()).hostname;
  const warnProxy = owner && process.env.WR_TRUST_PROXY !== "true" && !["localhost", "127.0.0.1", "[::1]"].includes(host);
  const publicIngest = process.env.WR_PUBLIC_INGEST_URL ?? "http://localhost:8080";

  const projectsPanel = <ProjectsPanel projects={projects} owner={owner} stats={perProject} ingest={publicIngest} />;
  const deletePanel = <UserDeleteForm projects={projectOptions} />;

  return (
    <div className="min-w-0">
      <div className="mt-2 mb-[18px]">
        <h1 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">{owner ? "Administration" : "Project administration"}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {owner ? "Manage projects, recording limits, access, and retained data." : "Manage recording settings and retained data for your assigned projects."}
        </p>
      </div>
      {stats && <StatsRow stats={stats} projectCount={projects.length} />}
      {owner && settings && members ? (
        <AdminTabs counts={{ projects: projects.length, members: members.length }}
          projects={projectsPanel}
          team={<div className="grid gap-[18px]">
            <MembersPanel members={members} projects={projectOptions} currentId={user.id} />
            <AddMemberForm projects={projectOptions} />
          </div>}
          settings={<div className="grid gap-[18px]">
            {warnProxy && (
              <div className="flex items-start gap-3 rounded-xl bg-warning/14 px-4 py-3.5 text-[13.5px] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warning)_28%,transparent)]">
                <TriangleAlert className="size-5 shrink-0 text-warning" />
                <div>
                  <b className="block font-semibold">Sign-in rate limit is shared</b>
                  <p className="text-foreground/75">
                    Public sign-in shares one request limit. Set <code className="rounded-md bg-warning/18 px-1.5 py-px font-mono text-xs">WR_TRUST_PROXY=true</code> after
                    configuring the reverse proxy to forward the client IP.
                  </p>
                </div>
              </div>
            )}
            <SettingsForm settings={settings} />
            {deletePanel}
          </div>} />
      ) : (
        <div className="grid gap-[18px]">{projectsPanel}{deletePanel}</div>
      )}
    </div>
  );
}
