import Link from "next/link";
import { ArrowRight, Bug } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, ApiError, currentUser } from "@/lib/api";
import type { Project, Settings } from "@/lib/models";
import type { Issue } from "./issue-filter";
import { IssueList } from "./issue-list";

type IssuePage = { issues: Issue[]; cursor: string };

const number = new Intl.NumberFormat("en");
// Server components render once per request, so one clock read keeps relative times stable through hydration.
const requestTime = () => Date.now();

export default async function IssuesPage({ searchParams }: PageProps<"/issues">) {
  const [params, projects, user] = await Promise.all([searchParams, api<Project[]>("/api/projects"), currentUser()]);
  const project = projects.find(({ id }) => id === params.project) ?? projects[0];
  const cursor = project?.id === params.project && typeof params.cursor === "string" ? params.cursor : "";
  const canManage = user.role === "owner" || user.role === "admin";
  const settings = user.role === "owner" ? await api<Settings>("/api/settings").catch(() => null) : null;
  let page: IssuePage = { issues: [], cursor: "" };
  let error = "";
  if (project) {
    try {
      const suffix = cursor ? "?" + new URLSearchParams({ cursor }) : "";
      page = await api<IssuePage>("/api/issues/" + encodeURIComponent(project.id) + suffix);
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      error = cause.message;
    }
  }
  // Counts cover the loaded page; "+" says older or newer pages hold more.
  const plus = cursor || page.cursor ? "+" : "";
  const open = page.issues.filter((issue) => issue.status === "open");
  const errors = open.reduce((sum, issue) => sum + issue.occurrences, 0);

  return (
    <div className="flex flex-col">
      <header className="mt-2 mb-[22px]">
        <h1 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.03em]">Error issues</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-muted-foreground">
          {page.issues.length > 0 && <>
            <Badge variant="destructive" className="[&>svg]:size-3.5!"><Bug aria-hidden />{number.format(open.length) + plus} open</Badge>
            <span><b className="font-semibold text-foreground tabular-nums">{number.format(errors) + plus}</b> errors</span>
            <i className="size-[3px] rounded-full bg-current opacity-50" aria-hidden />
          </>}
          <span>Console errors grouped by message{settings ? ", last " + settings.retention_days + " days" : " in retained recordings"}</span>
        </p>
      </header>
      {error ? (
        <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
      ) : !project || !page.issues.length ? (
        <section className="empty-state">
          <Bug className="mb-2 size-8 text-primary" aria-hidden />
          <h2>{project ? "No issues found" : user.role === "owner" ? "No projects yet" : "No projects assigned"}</h2>
          <p>{project ? "Recorded console errors will appear here." : user.role === "owner" ?
            "Create a project and install the recorder to start tracking errors." : "An owner can grant you access to a recording project."}</p>
          {!project && user.role === "owner" && <Button asChild className="mt-2">
            <Link href="/admin#projects">Create a project <ArrowRight data-icon="inline-end" /></Link>
          </Button>}
        </section>
      ) : (
        <IssueList
          key={project.id + cursor}
          issues={page.issues}
          project={project.id}
          canManage={canManage}
          plus={plus}
          now={requestTime()}
          newest={cursor ? "/issues?" + new URLSearchParams({ project: project.id }) : ""}
          older={page.cursor ? "/issues?" + new URLSearchParams({ project: project.id, cursor: page.cursor }) : ""}
        />
      )}
    </div>
  );
}
