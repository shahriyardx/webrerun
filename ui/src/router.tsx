import { lazy } from "react";
import { createBrowserRouter, Navigate, useLocation } from "react-router";

import LoginPage from "@/app/(auth)/login/page";
import SetupPage from "@/app/(auth)/setup/page";
import ConnectPage from "@/app/(auth)/connect/page";
import WorkspaceLayout from "@/app/(workspace)/layout";
import { NotFound } from "@/components/page-state";

// Pages load on first visit, so the sign-in screens stay small.
const OverviewPage = lazy(() => import("@/app/(workspace)/overview/page"));
const SessionsPage = lazy(() => import("@/app/(workspace)/sessions/page"));
const ReplayPage = lazy(() => import("@/app/(workspace)/sessions/[project]/[sid]/page"));
const IssuesPage = lazy(() => import("@/app/(workspace)/issues/page"));
const AnalyticsPage = lazy(() => import("@/app/(workspace)/analytics/page"));
const AdminPage = lazy(() => import("@/app/(workspace)/admin/page"));
const ProjectsPage = lazy(() => import("@/app/(workspace)/projects/page"));
const AccountPage = lazy(() => import("@/app/(workspace)/settings/page"));

/** Overview moved from /overview to /. Old links and bookmarks keep their filters. */
function OldOverviewLink() {
  const { search } = useLocation();
  return <Navigate to={"/" + search} replace />;
}

export const router = createBrowserRouter([
  { path: "/login", Component: LoginPage },
  { path: "/setup", Component: SetupPage },
  { path: "/connect", Component: ConnectPage },
  {
    Component: WorkspaceLayout,
    children: [
      { path: "/", Component: OverviewPage },
      { path: "/overview", Component: OldOverviewLink },
      { path: "/sessions", Component: SessionsPage },
      { path: "/sessions/:project/:sid", Component: ReplayPage },
      { path: "/issues", Component: IssuesPage },
      { path: "/analytics", Component: AnalyticsPage },
      { path: "/admin", Component: AdminPage },
      { path: "/projects", Component: ProjectsPage },
      { path: "/settings", Component: AccountPage },
      { path: "*", Component: NotFound },
    ],
  },
]);
