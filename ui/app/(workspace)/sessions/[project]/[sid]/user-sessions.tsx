import { Link } from "react-router";
import { ArrowRight, CircleAlert, CloudOff, Monitor, Play } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { duration } from "@/lib/format";
import { sessionQuery } from "@/lib/filters";
import { sessionPath, type Session, type SessionPage } from "@/lib/models";
import { encodeQuery } from "@/lib/query";
import { useApi } from "@/lib/use-api";
import { deviceIcons, startedLabel } from "../../session-table";

const SHOWN = 5;

/** The search for this person's sessions: the user ID, or the email when there is no ID. Empty for anonymous visitors. */
export function userSessionsQuery(session: Session) {
  const condition = session.user_id ? { f: "user", o: "is", v: session.user_id } : session.email ? { f: "email", o: "is", v: session.email } : null;
  return condition ? sessionQuery({ project: session.project_id, q: encodeQuery({ m: "all", c: [condition] }) }) : "";
}

/** Mockup 36, option A: the same person's other recent sessions, under Replay notes. Hidden when there are none. */
export function UserSessions({ session }: { session: Session }) {
  const query = userSessionsQuery(session);
  const found = useApi<SessionPage>(query ? "/api/sessions?" + query : null);
  const others = (found.data?.sessions ?? []).filter((other) => other.session_id !== session.session_id);
  if (!others.length) return null;
  return (
    <section aria-label="Other sessions by this user" className="mb-4 overflow-hidden rounded-card bg-surface shadow-(--hairline)">
      <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] py-4">
        <div>
          <h2 className="text-[15px] font-semibold">Other sessions by this user</h2>
          <p className="text-[12.5px] text-muted-foreground">Matched by {session.user_id ? "user ID" : "email"} · newest first</p>
        </div>
        <Button asChild variant="ghost" size="sm" className="text-primary">
          <Link to={"/sessions?" + query}>See all in Sessions<ArrowRight data-icon="inline-end" /></Link>
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead>
            <tr className="border-y border-foreground/8 text-left text-xs text-muted-foreground">
              {["Started", "Length", "Pages", "Problems", "Device"].map((label) => <th key={label} scope="col" className="px-[18px] py-2 font-medium">{label}</th>)}
              <th scope="col"><span className="sr-only">Watch</span></th>
            </tr>
          </thead>
          <tbody>
            {others.slice(0, SHOWN).map((other) => {
              const href = "/sessions/" + sessionPath(other.project_id, other.session_id);
              const DeviceIcon = deviceIcons[other.device] ?? Monitor;
              return (
                <tr key={other.session_id} className="group/row relative border-b border-foreground/6 last:border-0 hover:bg-surface-box">
                  <td className="px-[18px] py-2.5 font-medium whitespace-nowrap tabular-nums">
                    <Link to={href} className="outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
                      {startedLabel(other.started_at)}
                    </Link>
                  </td>
                  <td className="px-[18px] font-mono text-[12.5px] whitespace-nowrap">{duration(other.last_seen - other.started_at)}</td>
                  <td className="px-[18px] whitespace-nowrap text-muted-foreground">{other.pages} {other.pages === 1 ? "page" : "pages"}</td>
                  <td className="px-[18px]">
                    <div className="flex flex-wrap gap-1.5">
                      {other.errors > 0 && <Badge variant="destructive"><CircleAlert />{other.errors} {other.errors === 1 ? "error" : "errors"}</Badge>}
                      {other.failed > 0 && <Badge variant="warning"><CloudOff />{other.failed} failed</Badge>}
                      {!other.errors && !other.failed && <span className="text-[12.5px] text-muted-foreground/70">None</span>}
                    </div>
                  </td>
                  <td className="px-[18px] whitespace-nowrap text-muted-foreground">
                    <DeviceIcon className="mr-2 inline size-4 align-[-3px]" aria-hidden />{[other.browser, other.os].filter(Boolean).join(" · ") || "Unknown"}
                  </td>
                  <td className="pr-[18px] text-right">
                    <span className="inline-flex items-center gap-1 rounded-control px-2.5 py-1 text-[12.5px] font-medium shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_12%,transparent)] group-hover/row:text-primary" aria-hidden>
                      <Play className="size-3.5 fill-current" />Watch
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
