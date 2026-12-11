import { Fragment, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, CircleAlert, CircleStop, Clock, CloudOff, FileText, Monitor, Timer } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loading, NotFound, PageError } from "@/components/page-state";
import { dateTime, duration } from "@/lib/format";
import { validSession, type Log, type NetworkRequest, type PageView, type Session, type Signal } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { useWorkspace } from "../../../workspace";
import { Avatar } from "./avatar";
import { ReplayWorkspace } from "./replay";
import type { ReplayNote } from "./replay-notes";
import { DeleteSession } from "./delete";

const plural = (count: number, word: string) => count + " " + word + (count === 1 ? "" : "s");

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
    session.name && session.email && <span key="email" className="font-mono text-[12.5px] text-foreground/78">{session.email}</span>,
    <span key="start" className="inline-flex items-center gap-1.5"><Clock className="size-4" aria-hidden />{dateTime(session.started_at)}</span>,
    <span key="length" className="inline-flex items-center gap-1.5"><Timer className="size-4" aria-hidden /><span className="font-mono text-[12.5px] text-foreground/78">{duration(session.last_seen - session.started_at)}</span></span>,
    <span key="device" className="inline-flex items-center gap-1.5"><Monitor className="size-4" aria-hidden />{device || "Device unknown"}
      {session.width > 0 && session.height > 0 && <> · <span className="font-mono text-[12.5px] text-foreground/78">{session.width}×{session.height}</span></>}</span>,
    session.pages > 0 && <span key="pages" className="inline-flex items-center gap-1.5"><FileText className="size-4" aria-hidden />{plural(session.pages, "page")}</span>,
  ].filter(Boolean);

  const heading = (
    <>
      <Button asChild variant="outline" size="icon" className="replay-tip relative" data-tip="Back to Sessions">
        <Link to={"/sessions?project=" + encodeURIComponent(project)} aria-label="Back to Sessions"><ArrowLeft className="size-5" /></Link>
      </Button>
      <Avatar name={title} className="size-[46px] text-[15.5px] shadow-[0_0_0_3px_var(--background),0_0_0_4px_color-mix(in_srgb,var(--foreground)_10%,transparent)]" />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-1 text-[26px] leading-[1.15] font-semibold tracking-[-0.025em] wrap-anywhere">{title}</h1>
          {session.live
            ? <Badge variant="success" className="gap-1.5"><span className="size-1.5 animate-pulse rounded-full bg-current" />Live</Badge>
            : <Badge variant="secondary" className="border-border bg-surface-high text-foreground"><CircleStop />Ended</Badge>}
          {session.errors > 0 && <Badge variant="destructive"><CircleAlert />{plural(session.errors, "error")}</Badge>}
          {session.failed > 0 && <Badge variant="warning"><CloudOff />{plural(session.failed, "failed request")}</Badge>}
        </div>
        <div className="mt-[5px] flex flex-wrap items-center gap-2.5 text-[13px] text-muted-foreground">
          {meta.map((item, index) => (
            <Fragment key={index}>
              {index > 0 && <i className="size-[3px] rounded-full bg-current opacity-55" aria-hidden />}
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
