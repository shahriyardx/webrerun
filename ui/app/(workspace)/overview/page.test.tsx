// @vitest-environment jsdom

import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Role } from "@/lib/models";
import { renderInWorkspace } from "../test-workspace";
import OverviewPage from "./page";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));
vi.mock("../sessions/session-table", () => ({ SessionTable: () => null }));
vi.mock("./activity-chart", () => ({ ActivityChart: () => null }));

const project = { id: "123456789abc", name: "Example" };
const totals = { sessions: 0, unique_users: 0, identified_sessions: 0, error_sessions: 0,
  failed_requests: 0, network_requests: 0, median_duration_ms: 0, pageviews: 0 };
const emptyOverview = {
  from: Date.UTC(2026, 11, 1),
  to: Date.UTC(2026, 11, 8),
  comparison_available: false,
  current: totals,
  previous: totals,
  hourly: [],
  top_errors: [],
  browsers: [],
  pages: [],
  recent: [],
  live_sessions: 0,
};
const storage = { screen_bytes: 1, index_bytes: 1, retained_sessions: 0, oldest_started_at: 0 };

async function renderOverview(role: Role, projects: (typeof project)[], overviewStorage?: typeof storage) {
  api.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/overview?")) return { ...emptyOverview, storage: overviewStorage };
    throw new Error("Unexpected API request " + path);
  });
  const { container } = renderInWorkspace(<OverviewPage />, { url: "/overview?project=000000000000", role, projects });
  if (projects.length) await screen.findByText("Most visited pages");
  return container.innerHTML;
}

afterEach(() => {
  cleanup();
  api.mockReset();
});

describe("Overview workspace roles", () => {
  it("directs a scoped user without assignments to the owner", async () => {
    const html = await renderOverview("viewer", []);
    expect(html).toContain("No projects assigned");
    expect(html).not.toContain("Create a project");
    await waitFor(() => expect(api).not.toHaveBeenCalled());
  });

  it("keeps project creation for the owner", async () => {
    const html = await renderOverview("owner", []);
    expect(html).toContain("No projects yet");
    expect(html).toContain("Create a project");
  });

  it("shows viewer analytics for an assigned project and hides management and installation-wide storage", async () => {
    const html = await renderOverview("viewer", [project], storage);
    expect(html).toContain("Most visited pages");
    expect(html).not.toContain("Install recorder");
    expect(html).not.toContain("Search index");
    expect(api).toHaveBeenCalledWith("/api/overview?project=" + project.id + "&days=7", expect.anything());
  });

  it("exposes installation controls for a scoped administrator without storage data", async () => {
    const html = await renderOverview("admin", [project]);
    expect(html).toContain("Install recorder");
    expect(html).not.toContain("Search index");
  });

  it("renders installation-wide storage for the owner when it is available", async () => {
    const html = await renderOverview("owner", [project], storage);
    expect(html).toContain("Search index");
  });
});
