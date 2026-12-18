import { Fragment, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, Info } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Loading, NotFound, PageError } from "@/components/page-state";
import { dateTime, duration } from "@/lib/format";
import { parseVisit, visitOffset } from "@/lib/visit";
import { validSession, type Log, type NetworkRequest, type PageView, type Session, type Signal } from "@/lib/models";
import { useApi } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { useWorkspace } from "../../../workspace";
import { Avatar } from "./avatar";
import { ReplayWorkspace } from "./replay";
import type { ReplayNote } from "./replay-notes";
import { DeleteSession } from "./delete";
import { UserSessions } from "./user-sessions";

/** One row of the Details popover: a label on the left, the value on the right. */
function Detail({ label, mono, children }: { label: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 rounded-item px-2.5 py-[7px] text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 truncate text-right", mono && "font-mono text-[12.5px]")}>{children}</dd>
    </div>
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
  // From a Visited URL search: open where that page was first visited, unless ?t= says otherwise.
  const [visit] = useState(() => parseVisit(query.get("visit")));
  const failed = Object.values(loaded).find((part) => part.error)?.error;
  if (failed?.status === 404) return <NotFound />;
  if (failed) return <PageError message={failed.message} />;
  const session = loaded.session.data;
  if (!session || Object.values(loaded).some((part) => part.loading)) return <Loading shape="replay" />;
  const [logs, network, pages, signals, notes] = [loaded.logs.data ?? [], loaded.network.data ?? [], loaded.pages.data ?? [],
    loaded.signals.data ?? [], loaded.notes.data ?? []];
  const visited = startAt === null && visit ? visitOffset(visit, pages, session.started_at) : null;
  const parsedTime = visited ?? (startAt === null ? 0 : Number(startAt));
  const initialTime = Number.isFinite(parsedTime) ? Math.max(0, parsedTime) : 0;
  const title = session.name || session.email || session.user_id || "Anonymous session";
  // Mockup 32, option A: the header keeps who and on what; everything else is in Details.
  const kind = session.device && session.device.toLowerCase();
  const device = session.browser ? session.browser + (kind ? " on " + kind : "") : session.os || (kind && kind[0].toUpperCase() + kind.slice(1));
  const email = session.email && session.email !== title ? session.email : "";
  const line = [email && <span key="email" className="truncate font-mono text-[12.5px] text-foreground/78">{email}</span>,
    device && <span key="device" className="shrink-0 whitespace-nowrap">{device}</span>].filter(Boolean);
  const capitalized = (text: string) => text && text[0].toUpperCase() + text.slice(1);

  const details = (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Session details" className="-my-1 size-6 shrink-0 text-muted-foreground max-sm:size-8 [&_svg]:size-[15px]!"><Info /></Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-1.5">
        <dl aria-label="Session details">
          <Detail label="Started">{dateTime(session.started_at)}</Detail>
          <Detail label="Length" mono>{duration(session.last_seen - session.started_at)}</Detail>
          {session.browser && <Detail label="Browser">{session.browser}</Detail>}
          {session.os && <Detail label="System">{session.os}</Detail>}
          {session.device && <Detail label="Device">{capitalized(session.device)}</Detail>}
          {session.width > 0 && session.height > 0 && <Detail label="Screen" mono>{session.width}×{session.height}</Detail>}
          <Detail label="Pages">{session.pages}</Detail>
          {session.user_id && <Detail label="User ID" mono>{session.user_id}</Detail>}
          <Detail label="Session ID" mono>{sid}</Detail>
        </dl>
      </PopoverContent>
    </Popover>
  );

  const heading = (
    <>
      {/* Phones: a plain "Sessions" back link on its own line (see ReplayWorkspace's header grid). */}
      <Button asChild variant="outline" size="icon" data-tip="Back to Sessions"
        className="replay-tip relative max-sm:col-span-2 max-sm:mb-2.5 max-sm:size-auto max-sm:gap-1.5 max-sm:justify-self-start max-sm:bg-transparent! max-sm:text-[13px] max-sm:text-muted-foreground max-sm:shadow-none!">
        <Link to={"/sessions?project=" + encodeURIComponent(project)} aria-label="Back to Sessions">
          <ArrowLeft className="size-5 max-sm:size-[18px]" /><span className="sm:hidden">Sessions</span>
        </Link>
      </Button>
      <Avatar name={title} className="size-[42px] text-[15px] shadow-[0_0_0_3px_var(--background),0_0_0_4px_color-mix(in_srgb,var(--foreground)_10%,transparent)] max-sm:size-10 max-sm:text-sm" />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-[21px] leading-[1.2] font-semibold tracking-[-0.02em] max-sm:text-[19px]">{title}</h1>
          {session.live && <Badge variant="success" className="shrink-0 gap-1.5"><span className="size-1.5 animate-pulse rounded-full bg-current" />Live</Badge>}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
          {line.map((item, index) => (
            <Fragment key={index}>
              {index > 0 && <i className="size-[3px] shrink-0 rounded-full bg-current opacity-55" aria-hidden />}
              {item}
            </Fragment>
          ))}
          {details}
        </div>
      </div>
    </>
  );

  return (
    <>
    <ReplayWorkspace key={path} url={root + "/events"} startedAt={session.started_at} duration={session.last_seen - session.started_at}
      initialTime={initialTime} logs={logs} network={network} pages={pages} signals={signals}
      heading={heading}
      actions={(user.role === "owner" || user.role === "admin") && <DeleteSession project={project} sid={sid} live={session.live} />}
      notes={{ project, sid, entries: notes, canWrite: user.role !== "viewer" }} />
    <UserSessions key={"others:" + path} session={session} />
    </>
  );
}
