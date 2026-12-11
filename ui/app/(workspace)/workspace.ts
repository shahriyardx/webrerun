import { createContext, useContext } from "react";

import type { CurrentUser, Project, Settings } from "@/lib/models";

/** What the workspace layout loaded once for every page: the signed-in user, their projects, and (owners) settings. */
export type Workspace = { user: CurrentUser; projects: Project[]; settings?: Settings };

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace needs the workspace layout");
  return workspace;
}
