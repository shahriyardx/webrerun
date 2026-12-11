// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));

import { UserDeleteForm } from "./forms";
import { ProjectsPanel } from "./projects";

// Radix measures controls; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

afterEach(() => {
  cleanup();
  api.mockReset();
});

const errorOf = (input: HTMLElement) => {
  const id = input.getAttribute("aria-describedby");
  return id ? document.getElementById(id)?.textContent ?? null : null;
};

test("the project editor shows an origin error under its box, clears it as you fix it, and creates the project", async () => {
  api.mockResolvedValue(undefined);
  render(<ProjectsPanel projects={[]} owner ingest="https://records.example.test" />);
  fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Shop" } });
  const origins = screen.getByLabelText("Allowed websites");
  fireEvent.change(origins, { target: { value: "https://shop.example.com/app" } });
  fireEvent.keyDown(origins, { key: "Enter" });
  await waitFor(() => expect(errorOf(origins)).toBe("Use an origin like https://app.example.com, with no path."));
  expect(origins.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(origins, { target: { value: "https://shop.example.com" } });
  await waitFor(() => expect(origins.getAttribute("aria-invalid")).toBeNull());
  fireEvent.keyDown(origins, { key: "Enter" });
  await screen.findByRole("button", { name: "Remove https://shop.example.com" });
  expect((origins as HTMLInputElement).value).toBe("");

  fireEvent.change(origins, { target: { value: "http://localhost:3000" } });
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));
  expect((await screen.findByRole("status")).textContent).toBe("Project created.");
  expect(JSON.parse(api.mock.calls[0][1].body)).toMatchObject({
    name: "Shop", origins: ["https://shop.example.com", "http://localhost:3000"], sample_rate: 100, recording_mode: "all", path_prefixes: [], mask_inputs: true,
  });
});

test("a project needs a website and a name before it is sent", async () => {
  render(<ProjectsPanel projects={[]} owner ingest="https://records.example.test" />);
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));
  await waitFor(() => expect(errorOf(screen.getByLabelText("Project name"))).toBe("Enter a project name."));
  expect(errorOf(screen.getByLabelText("Allowed websites"))).toBe("Add at least one website.");
  expect(api).not.toHaveBeenCalled();
});

test("source maps check the URL and file under their fields, and remove needs no file", async () => {
  api.mockResolvedValue(undefined);
  const project = { id: "aaaa00000000", key: "", name: "Shop", origins: ["https://shop.example.com"], sample_rate: 100, mask_inputs: true, network_bodies: false };
  render(<ProjectsPanel projects={[project]} owner ingest="https://records.example.test" />);
  const script = screen.getByLabelText("Compiled script URL");
  fireEvent.click(screen.getByRole("button", { name: "Upload map" }));
  await waitFor(() => expect(errorOf(script)).toBe("Enter the compiled script URL."));
  expect(errorOf(screen.getByLabelText("Source map file"))).toBe("Choose a source map file up to 4 MiB.");
  fireEvent.change(script, { target: { value: "https://shop.example.com/app.js" } });
  await waitFor(() => expect(errorOf(script)).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Remove map" }));
  await screen.findByText("Source map removed.");
  expect(api).toHaveBeenCalledWith("/api/projects/aaaa00000000/source-maps?script=https%3A%2F%2Fshop.example.com%2Fapp.js", { method: "DELETE" });
});

const key = "0123456789abcdef01234567";
const shop = { id: "aaaa00000000", key, name: "Shop", origins: ["https://shop.example.com"], sample_rate: 100, mask_inputs: true, network_bodies: false };
const ingest = "https://records.example.test";

test("install code folds to one line once the project has sessions, and opens first, with the key, while it has none", () => {
  const { unmount } = render(<ProjectsPanel projects={[shop]} owner stats={{ [shop.id]: { sessions: 12, bytes: 4096 } }} ingest={ingest} />);
  expect(screen.getByText("12 sessions")).toBeTruthy();
  const show = screen.getByRole("button", { name: "Show install code" });
  expect(show.getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelector("pre")).toBeNull();
  expect(screen.getByText(key)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy project key" })).toBeTruthy();
  fireEvent.click(show);
  expect(document.querySelector("pre")?.textContent).toContain('data-key="' + key + '"');
  unmount();

  render(<ProjectsPanel projects={[shop]} owner stats={{}} ingest={ingest} />);
  expect(screen.getByText("0 sessions")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hide install code" }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("heading", { level: 2 })[0].textContent).toBe("Install the recorder");
  expect(document.querySelector("pre")?.textContent).toContain('data-key="' + key + '"');
  expect((screen.getByLabelText("Project key") as HTMLInputElement).value).toBe(key);
});

test("the save bar appears only after a change, says what changed, saves, and goes away on Discard", async () => {
  api.mockResolvedValue(undefined);
  render(<ProjectsPanel projects={[shop]} owner ingest={ingest} />);
  const rate = screen.getByLabelText("Record rate (%)") as HTMLInputElement;
  expect(screen.queryByRole("button", { name: "Save project" })).toBeNull();

  fireEvent.change(rate, { target: { value: "25" } });
  await screen.findByText("Unsaved change: Record rate");
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save project" })).toBeNull());
  expect(rate.value).toBe("100");

  fireEvent.change(rate, { target: { value: "25" } });
  fireEvent.click(screen.getByRole("switch", { name: /Mask input values/ }));
  await screen.findByText("Unsaved changes: Record rate, Mask input values");
  fireEvent.click(screen.getByRole("button", { name: "Save project" }));
  expect((await screen.findByText("Project saved.")).closest("[role=status]")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Save project" })).toBeNull();
  expect(api.mock.calls[0][0]).toBe("/api/projects/aaaa00000000");
  expect(JSON.parse(api.mock.calls[0][1].body)).toMatchObject({ sample_rate: 25, mask_inputs: false });
});

test("the danger zone holds Remove project for owners and the user-recordings deletion for admins", () => {
  const zone = () => screen.getByRole("heading", { name: "Danger zone" }).closest("section")!;
  const { unmount } = render(<ProjectsPanel projects={[shop]} owner ingest={ingest} />);
  expect(within(zone()).getByRole("button", { name: "Remove project" })).toBeTruthy();
  unmount();

  render(
    <ProjectsPanel projects={[shop]} owner={false} ingest={ingest}>
      <UserDeleteForm zone projects={[{ id: shop.id, name: shop.name }]} />
    </ProjectsPanel>,
  );
  expect(within(zone()).queryByRole("button", { name: "Remove project" })).toBeNull();
  expect(within(zone()).getByLabelText("User ID or email")).toBeTruthy();
  expect(within(zone()).getByRole("button", { name: "Delete user recordings" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "New project" })).toBeNull();
});
