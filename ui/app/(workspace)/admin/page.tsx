import { Database, FolderOpen, SquarePlay, TriangleAlert } from "lucide-react";
import { Navigate } from "react-router";

import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { Loading, PageError } from "@/components/page-state";
import { formatBytes } from "@/lib/format";
import type { Member, Meta, Settings } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { useWorkspace } from "../workspace";
import { MembersPanel, SettingsForm, UserDeleteForm } from "./forms";
import { AdminTabs } from "./tabs";

type Stats = {
  projects: { project_id: string; sessions: number; bytes: number }[];
  daily: { day: string; sessions: number }[];
};

function Stat({ icon, tone, label, value, unit, children }: {
  icon: React.ReactNode; tone: TileTone; label: string; value: string; unit?: string; children?: React.ReactNode;
}) {
  return (
    // Phones: a small number without the icon or the chart, three to a row.
    <div className="flex items-center gap-3.5 rounded-2xl bg-surface px-5 py-4 shadow-(--hairline) animate-in fade-in-0 slide-in-from-bottom-1.5 duration-500 max-sm:min-w-0 max-sm:rounded-xl max-sm:px-3 max-sm:py-2.5">
      <IconTile tone={tone} size="md" className="rounded-[12px] max-sm:hidden [&_svg]:size-[19px]">{icon}</IconTile>
      <div className="max-sm:min-w-0">
        <div className="text-[13px] font-medium text-muted-foreground max-sm:text-[11.5px] max-sm:leading-tight">{label}</div>
        <div className="text-[26px] leading-[1.15] font-semibold tracking-[-0.03em] tabular-nums max-sm:mt-0.5 max-sm:text-lg">
          {value}{unit && <small className="ml-1 text-[15px] font-medium tracking-normal text-muted-foreground max-sm:ml-0.5 max-sm:text-xs">{unit}</small>}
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
    <section aria-label="Workspace totals" className="mb-[22px] grid gap-4 max-sm:mb-4 max-sm:grid-cols-3 max-sm:gap-2 lg:grid-cols-[1.5fr_1fr_1fr]">
      <Stat icon={<SquarePlay />} tone="primary" label="Recorded sessions" value={stats.projects.reduce((sum, row) => sum + row.sessions, 0).toLocaleString("en")}>
        <div className="ml-auto max-sm:hidden" title="Sessions per day, last 7 days">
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

export default function AdminPage() {
  const { user } = useWorkspace();
  // Projects live on /projects; the rest of administration is for owners only.
  if (user.role === "admin") return <Navigate to="/projects" replace />;
  if (user.role !== "owner") return <Navigate to="/sessions" replace />;
  return <Administration />;
}

function Administration() {
  const { user, projects } = useWorkspace();
  const loaded = {
    stats: useApi<Stats>("/api/stats"),
    settings: useApi<Settings>("/api/settings"),
    members: useApi<Member[]>("/api/admins"),
    meta: useApi<Meta>("/api/meta"),
  };
  const failed = Object.values(loaded).find((part) => part.error)?.error;
  if (failed) return <PageError message={failed.message} />;
  const [stats, settings, members, meta] = [loaded.stats.data, loaded.settings.data, loaded.members.data, loaded.meta.data];
  if (!stats || !settings || !members || !meta) return <Loading />;
  const projectOptions = projects.map(({ id, name }) => ({ id, name }));
  const host = new URL(meta.ui_origin).hostname;
  const warnProxy = !meta.trust_proxy && !["localhost", "127.0.0.1", "[::1]"].includes(host);

  return (
    <div className="min-w-0">
      <div className="mt-2 mb-[18px]">
        <h1 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">Administration</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">Manage access, recording limits, and retained data.</p>
      </div>
      <StatsRow stats={stats} projectCount={projects.length} />
      <AdminTabs members={members.length}
        team={<MembersPanel members={members} projects={projectOptions} currentId={user.id} />}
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
          <UserDeleteForm projects={projectOptions} />
        </div>} />
    </div>
  );
}
