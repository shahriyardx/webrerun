import { Fragment, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, CircleAlert, CircleStop, Clock, CloudOff, FileText, Monitor, Timer, type LucideIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loading, NotFound, PageError } from "@/components/page-state";
import { dateTime, duration } from "@/lib/format";
import { validSession, type Log, type NetworkRequest, type PageView, type Session, type Signal } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { useWorkspace } from "../../../workspace";
import { Avatar } from "./avatar";
import { ReplayWorkspace } from "./replay";
import type { ReplayNote } from "./replay-notes";
import { DeleteSession } from "./delete";

const plural = (count: number, word: string) => count + " " + word + (count === 1 ? "" : "s");

/** Desktop: icon and value inline. Phones: a grid cell with a small label above a truncated value. */
function Fact({ label, Icon, wide, children }: { label: string; Icon: LucideIcon; wide?: boolean; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 max-sm:grid max-sm:min-w-0 max-sm:gap-0.5", wide && "max-sm:col-span-2")}>
      <Icon className="size-4 max-sm:hidden" aria-hidden />
      <small className="text-[11px] sm:hidden">{label}</small>
      <span className="contents max-sm:block max-sm:truncate max-sm:text-foreground">{children}</span>
    </span>
  );
}

export default function ReplayPage() {
  const { project = "", sid = "" } = useParams();
  return validSession(project, sid) ? <Replay key={project + "/" + sid} project={project} sid={sid} /> : <NotFound />;
}

function Replay({ project, sid }: { project: string; sid: string }) {
  const [query] = useSearchParams();
  const { user } = useWorkspace();
  const path = project + "/" + sid;
  const root = "/api/sessions/" + path;
  // The six requests run in parallel.
  const loaded = {
    session: useApi<Session>(root),
    logs: useApi<Log[]>(root + "/logs"),
    network: useApi<NetworkRequest[]>(root + "/network"),
    pages: useApi<PageView[]>(root + "/pages"),
    signals: useApi<Signal[]>(root + "/signals"),
    notes: useApi<ReplayNote[]>(root + "/notes"),
  };
  // The start time comes from the link once; later ?t= changes come from the player itself.
  const [startAt] = useState(() => query.get("t"));
  const failed = Object.values(loaded).find((part) => part.error)?.error;
  if (failed?.status === 404) return <NotFound />;
  if (failed) return <PageError message={failed.message} />;
  const session = loaded.session.data;
  if (!session || Object.values(loaded).some((part) => part.loading)) return <Loading shape="replay" />;
  const [logs, network, pages, signals, notes] = [loaded.logs.data ?? [], loaded.network.data ?? [], loaded.pages.data ?? [],
    loaded.signals.data ?? [], loaded.notes.data ?? []];
  const parsedTime = startAt === null ? 0 : Number(startAt);
  const initialTime = Number.isFinite(parsedTime) ? Math.max(0, parsedTime) : 0;
  const title = session.name || session.email || session.user_id || "Anonymous session";
  const device = [[session.browser, session.os].filter(Boolean).join(" / "), session.device && session.device[0].toUpperCase() + session.device.slice(1)]
    .filter(Boolean).join(" · ");
  const meta = [
    session.name && session.email && <span key="email" className="font-mono text-[12.5px] text-foreground/78 max-sm:hidden">{session.email}</span>,
    <Fact key="start" label="When" Icon={Clock}>{dateTime(session.started_at)}</Fact>,
    <Fact key="length" label="Length" Icon={Timer}><span className="font-mono text-[12.5px] text-foreground/78">{duration(session.last_seen - session.started_at)}</span></Fact>,
    <Fact key="device" label="Device" Icon={Monitor} wide={device.length + (session.width > 0 ? 11 : 0) > 24}>{device || "Device unknown"}
      {session.width > 0 && session.height > 0 && <> · <span className="font-mono text-[12.5px] text-foreground/78">{session.width}×{session.height}</span></>}</Fact>,
    session.pages > 0 && <Fact key="pages" label="Pages" Icon={FileText}>
      <span className="max-sm:hidden">{plural(session.pages, "page")}</span><span className="sm:hidden">{session.pages}</span></Fact>,
  ].filter(Boolean);

  const heading = (
    <>
      {/* Phones: a plain "Sessions" back link on its own line (see ReplayWorkspace's header grid). */}
      <Button asChild variant="outline" size="icon" data-tip="Back to Sessions"
        className="replay-tip relative max-sm:col-span-2 max-sm:mb-2.5 max-sm:size-auto max-sm:gap-1.5 max-sm:justify-self-start max-sm:bg-transparent! max-sm:text-[13px] max-sm:text-muted-foreground max-sm:shadow-none!">
        <Link to={"/sessions?project=" + encodeURIComponent(project)} aria-label="Back to Sessions">
          <ArrowLeft className="size-5 max-sm:size-[18px]" /><span className="sm:hidden">Sessions</span>
        </Link>
      </Button>
      <Avatar name={title} className="size-[46px] text-[15.5px] shadow-[0_0_0_3px_var(--background),0_0_0_4px_color-mix(in_srgb,var(--foreground)_10%,transparent)] max-sm:row-span-2 max-sm:size-10 max-sm:text-sm" />
      <div className="min-w-0 max-sm:contents">
        <div className="flex flex-wrap items-center gap-2 max-sm:contents">
          <h1 className="mr-1 text-[26px] leading-[1.15] font-semibold tracking-[-0.025em] wrap-anywhere max-sm:mr-0 max-sm:truncate max-sm:text-xl">{title}</h1>
          {session.name && session.email && <span className="truncate font-mono text-[12.5px] text-muted-foreground sm:hidden">{session.email}</span>}
          {/* Phones: one line of status pills (Ended is left out), or none at all. */}
          <span className={cn("contents max-sm:col-span-2 max-sm:mt-3 max-sm:flex-wrap max-sm:gap-1.5",
            session.live || session.errors > 0 || session.failed > 0 ? "max-sm:flex" : "max-sm:hidden")}>
          {session.live
            ? <Badge variant="success" className="gap-1.5"><span className="size-1.5 animate-pulse rounded-full bg-current" />Live</Badge>
            : <Badge variant="secondary" className="border-border bg-surface-high text-foreground max-sm:hidden"><CircleStop />Ended</Badge>}
          {session.errors > 0 && <Badge variant="destructive"><CircleAlert />{plural(session.errors, "error")}</Badge>}
          {session.failed > 0 && <Badge variant="warning"><CloudOff />{plural(session.failed, "failed request")}</Badge>}
          </span>
        </div>
        <div className="mt-[5px] flex flex-wrap items-center gap-2.5 text-[13px] text-muted-foreground max-sm:col-span-2 max-sm:mt-3 max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:gap-y-2 max-sm:text-[12.5px]">
          {meta.map((item, index) => (
            <Fragment key={index}>
              {index > 0 && <i className="size-[3px] rounded-full bg-current opacity-55 max-sm:hidden" aria-hidden />}
              {item}
            </Fragment>
          ))}
        </div>
      </div>
    </>
  );

  return (
    <ReplayWorkspace key={path} url={root + "/events"} startedAt={session.started_at} duration={session.last_seen - session.started_at}
      initialTime={initialTime} logs={logs} network={network} pages={pages} signals={signals}
      heading={heading}
      actions={(user.role === "owner" || user.role === "admin") && <DeleteSession project={project} sid={sid} live={session.live} />}
      notes={{ project, sid, entries: notes, canWrite: user.role !== "viewer" }} />
  );
}
