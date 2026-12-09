import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { api, ApiError } from "@/lib/api";
import { dateTime, duration } from "@/lib/format";
import { sessionPath, type Log, type NetworkRequest, type PageView, type Session } from "@/lib/models";
import { LiveBadge } from "../../session-table";
import { ReplayWorkspace } from "./replay";
import { DeleteSession } from "./delete";

export default async function ReplayPage({ params, searchParams }: PageProps<"/sessions/[project]/[sid]">) {
  const [{ project, sid }, query] = await Promise.all([params, searchParams]);
  const path = sessionPath(project, sid);
  const root = "/api/sessions/" + path;
  let session: Session;
  try {
    session = await api<Session>(root);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
  const [logs, network, pages] = await Promise.all([
    api<Log[]>(root + "/logs"),
    api<NetworkRequest[]>(root + "/network"),
    api<PageView[]>(root + "/pages"),
  ]);
  const parsedTime = typeof query.t === "string" ? Number(query.t) : 0;
  const initialTime = Number.isFinite(parsedTime) ? Math.max(0, parsedTime) : 0;
  return (
    <div className="flex flex-col gap-5">
      <Link className="flex w-fit items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-primary" href={"/sessions?project=" + encodeURIComponent(project)}>
        <ArrowLeft className="size-4" aria-hidden /> Sessions
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="page-heading min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="wrap-anywhere">{session.name || session.email || session.user_id || "Anonymous session"}</h1>
            {session.live ? <LiveBadge /> : <Badge variant="outline">Ended</Badge>}
          </div>
          <p>{dateTime(session.started_at)} · {duration(session.last_seen - session.started_at)} · {[session.browser, session.os].filter(Boolean).join(" / ") || "Device unknown"}</p>
        </div>
        <DeleteSession project={project} sid={sid} live={session.live} />
      </div>
      <ReplayWorkspace key={path} url={"/replay/" + path} startedAt={session.started_at} duration={session.last_seen - session.started_at}
        initialTime={initialTime} logs={logs} network={network} pages={pages} />
    </div>
  );
}
