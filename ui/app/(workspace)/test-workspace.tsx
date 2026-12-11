import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import type { Project, Role } from "@/lib/models";
import { WorkspaceContext } from "./workspace";

/** Renders a workspace page at `url` as the given role, the way the workspace layout would. */
export function renderInWorkspace(page: React.ReactElement, { url, role = "owner", projects = [] }: {
  url: string; role?: Role; projects?: Partial<Project>[];
}) {
  const user = { id: "me", traits: { email: "me@example.test" }, role, project_ids: [] };
  return render(
    <MemoryRouter initialEntries={[url]}>
      <WorkspaceContext value={{ user, projects: projects as Project[] }}>{page}</WorkspaceContext>
    </MemoryRouter>,
  );
}
