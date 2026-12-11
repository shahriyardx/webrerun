import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import {
  Activity, Bug, ChevronsUpDown, CircleUserRound, Ellipsis, FolderOpen, House, LogOut,
  Menu, PanelLeft, Search, Settings2, Video,
} from "lucide-react";
import { z } from "zod";

import { ThemeMenuItem } from "@/components/theme-toggle";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconTile } from "@/components/ui/icon-tile";
import { Kbd } from "@/components/ui/kbd";
import { sessionQuery as toSessionQuery } from "@/lib/filters";
import { avatarColor, initial } from "@/lib/format";
import { useZodForm } from "@/lib/form";
import { api } from "@/lib/http";
import { roleLabels, type Role } from "@/lib/models";

const searchSchema = z.object({ user: z.string().trim() });

const roleDots: Record<Role, string> = { owner: "bg-violet-500", admin: "bg-primary", viewer: "bg-teal-500" };

export type WorkspaceProject = { id: string; name: string };

export function WorkspaceNav({
  projects, email, role, retentionDays,
}: { projects: WorkspaceProject[]; email: string; role: Role; retentionDays?: number }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const search = useZodForm(searchSchema, { user: "" });
  const { setFocus } = search;
  const [collapsed, setCollapsed] = useState(false);
  // Mobile only: the sidebar is a left sheet. Following a link or pressing Escape closes it.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const overview = pathname === "/";
  const sessions = pathname.startsWith("/sessions");
  const issues = pathname === "/issues";
  const analytics = pathname === "/analytics";
  const replay = sessions && pathname !== "/sessions";
  const admin = pathname === "/admin";
  const projectsPage = pathname === "/projects";
  const owner = role === "owner";
  const managesProjects = owner || role === "admin";
  const account = pathname === "/settings";
  const section = overview ? "Overview" : admin ? "Administration" : projectsPage ? "Projects" :
    account ? "Account" : replay ? "Replay" : issues ? "Issues" : analytics ? "Analytics" : "Sessions";
  const selected = query.get("project") ?? (replay ? pathname.split("/")[2] : null);
  const project = projects.find(({ id }) => id === selected) ?? projects[0];
  const sessionQuery = new URLSearchParams(project && { project: project.id });
  const overviewQuery = new URLSearchParams(sessionQuery);
  const days = query.get("days");
  if (days && overview) overviewQuery.set("days", days);
  const toOverview = "/" + (overviewQuery.size ? "?" + overviewQuery : "");
  const withProject = (path: string) => path + (sessionQuery.size ? "?" + sessionQuery : "");

  // ⌘K / Ctrl+K jumps to the quick search, like the rest of the Board UI family.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCollapsed(false);
        requestAnimationFrame(() => setFocus("user"));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setFocus]);

  function switchProject(id: string) {
    const destination = analytics ? "/analytics" : issues ? "/issues" : overview || (!sessions && !admin && !account) ? "/" : "/sessions";
    const params = overview ? new URLSearchParams(overviewQuery) :
      pathname === "/sessions" ? new URLSearchParams(query) : new URLSearchParams();
    params.set("project", id);
    setOpen(false);
    navigate(destination + "?" + params);
  }

  async function signOut() {
    // The cookie is cleared even if the request fails on the way back; the login page is a fresh start.
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    location.assign("/login");
  }

  const item = (href: string, current: boolean, Icon: typeof House, label: string) => (
    <Link className="nav-link" to={href} aria-current={current ? "page" : undefined} title={collapsed ? label : undefined}>
      <Icon aria-hidden /><span className="nav-label">{label}</span>
    </Link>
  );

  return (
    <>
      <a href="#workspace-content" className="workspace-skip">Skip to content</a>
      {open && <div className="workspace-backdrop" aria-hidden onClick={() => setOpen(false)} />}
      <aside id="workspace-sidebar" className="workspace-sidebar" aria-label="Workspace" data-open={open || undefined} data-collapsed={(collapsed && !open) || undefined}
        onClick={(event) => { if ((event.target as Element).closest("a")) setOpen(false); }}>
        <div className="sidebar-top">
          <Link to={toOverview} className="sidebar-brand" aria-label="WebRerun home">
            <span className="sidebar-logo" aria-hidden><svg viewBox="0 0 10 12"><path d="M0 0l10 6-10 6z" /></svg></span>
            <span className="nav-label">WebRerun</span>
          </Link>
          <button type="button" className="sidebar-collapse" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-pressed={collapsed} onClick={() => setCollapsed(!collapsed)}>
            <PanelLeft className="size-[18px]" aria-hidden />
          </button>
        </div>

        <form className="sidebar-search" role="search" noValidate
          onSubmit={search.handleSubmit(({ user }) => {
            search.reset();
            navigate("/sessions?" + toSessionQuery({ project: project?.id, user }));
          })}>
          <Search className="size-[18px] shrink-0" aria-hidden />
          <input type="search" placeholder="Quick Search" aria-label="Search sessions by user"
            maxLength={512} className="nav-label" {...search.register("user")} />
          <Kbd className="nav-label">⌘K</Kbd>
        </form>

        <nav className="workspace-nav-group" aria-label="Analyze">
          {item(toOverview, overview, House, "Overview")}
          {item(withProject("/sessions"), sessions, Video, "Sessions")}
          {item(withProject("/issues"), issues, Bug, "Issues")}
          {item(withProject("/analytics"), analytics, Activity, "Analytics")}
          {managesProjects && item("/projects", projectsPage, FolderOpen, "Projects")}
        </nav>

        <div className="workspace-sidebar-foot">
          <nav className="workspace-nav-group" aria-label="Manage workspace">
            {owner && item("/admin", admin, Settings2, "Administration")}
          </nav>
          {project ? (
            <DropdownMenu>
              <DropdownMenuTrigger className="sidebar-workspace w-full cursor-pointer text-left outline-none" aria-label="Workspace project">
                <IconTile tone="primary" size="md"><span className="text-sm font-bold">{initial(project.name)}</span></IconTile>
                <span className="nav-label grid min-w-0 leading-tight">
                  <span className="truncate font-semibold">{project.name}</span>
                  <span className="truncate text-[13px] text-muted-foreground">
                    {retentionDays !== undefined ? `Kept ${retentionDays} ${retentionDays === 1 ? "day" : "days"}` : `${projects.length} ${projects.length === 1 ? "project" : "projects"}`}
                  </span>
                </span>
                <ChevronsUpDown className="nav-label ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-60">
                <DropdownMenuLabel>Projects</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={project.id} onValueChange={switchProject}>
                  {projects.map((p) => (
                    <DropdownMenuRadioItem key={p.id} value={p.id}>
                      <span className="truncate">{p.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {managesProjects && <>
                  <div className="-mx-1.5 my-1 h-px bg-border" />
                  <Link to="/projects" className="flex h-9 items-center gap-2.5 rounded-xl px-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
                    <FolderOpen className="size-4" aria-hidden /> Manage projects
                  </Link>
                </>}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="sidebar-workspace">
              <IconTile tone="primary" size="md"><FolderOpen /></IconTile>
              {owner ? (
                <Link className="nav-label text-sm font-semibold hover:underline" to="/projects">Create a project</Link>
              ) : <p className="nav-label text-sm text-muted-foreground">No projects assigned</p>}
            </div>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger className="sidebar-account" aria-label="Account menu" title={email} data-current={account || undefined}>
              <span className="sidebar-avatar" style={{ background: avatarColor(email) }} aria-hidden>{initial(email)}</span>
              <span className="nav-label grid min-w-0 text-left leading-tight">
                <span className="truncate text-sm font-semibold">{email}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className={"size-1.5 rounded-full " + roleDots[role]} />{roleLabels[role]}
                </span>
              </span>
              <Ellipsis className="nav-label ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent side={collapsed ? "right" : "top"} align={collapsed ? "end" : "start"} className="w-(--radix-dropdown-menu-trigger-width) min-w-60">
              <DropdownMenuItem asChild><Link to="/settings"><CircleUserRound aria-hidden /> Account settings</Link></DropdownMenuItem>
              <ThemeMenuItem />
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={signOut}><LogOut aria-hidden /> Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
      <div className="workspace-topbar" aria-label="Current view">
        <button type="button" className="workspace-menu" aria-label="Open menu" aria-controls="workspace-sidebar" aria-expanded={open}
          onClick={() => setOpen(true)}>
          <Menu className="size-5" aria-hidden />
        </button>
        <span className="font-semibold text-foreground">{section}</span>
      </div>
    </>
  );
}
