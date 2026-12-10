import { cookies } from "next/headers";
import { api, currentUser } from "@/lib/api";
import { themeCookie } from "@/lib/theme";
import type { Project, Settings } from "@/lib/models";
import { WorkspaceNav } from "./workspace-nav";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const [user, projects] = await Promise.all([
    currentUser(),
    api<Project[]>("/api/projects"),
  ]);
  const settings = user.role === "owner" ? await api<Settings>("/api/settings") : null;
  const theme = (await cookies()).get(themeCookie)?.value === "dark" ? "dark" : "light";

  return (
    <div className="workspace-shell">
      <WorkspaceNav
        projects={projects.map(({ id, name }) => ({ id, name }))}
        email={user.traits.email}
        role={user.role}
        retentionDays={settings?.retention_days}
        theme={theme}
      />
      <main id="workspace-content" className="workspace-content" tabIndex={-1}>{children}</main>
    </div>
  );
}
