// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));
// Radix measures controls; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

import { SavedSearches } from "./saved-searches";

afterEach(() => { cleanup(); api.mockReset(); });

const project = "aaaa00000000";
const renderSaved = () => render(<MemoryRouter>
  <SavedSearches project={project} query={"project=" + project + "&errors=true"} searches={[{ id: "s1", name: "Errors", query: "errors=true" }]} />
</MemoryRouter>);

test("the name is checked under its field before the search is saved", async () => {
  api.mockResolvedValue(undefined);
  renderSaved();
  fireEvent.click(screen.getByRole("button", { name: "Saved searches" }));
  fireEvent.click(screen.getByRole("button", { name: "Save current search…" }));
  const name = screen.getByLabelText("Saved search name");
  fireEvent.click(screen.getByRole("button", { name: "Save search" }));
  expect((await screen.findByText("Name this search.")).id).toBe("saved-search-name-error");
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(api).not.toHaveBeenCalled();
  fireEvent.change(name, { target: { value: "Checkout friction" } });
  await waitFor(() => expect(screen.queryByText("Name this search.")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Save search" }));
  expect((await screen.findByRole("status")).textContent).toBe("Search saved.");
  expect(api).toHaveBeenCalledWith("/api/saved-searches/" + project, {
    method: "POST", body: JSON.stringify({ name: "Checkout friction", query: "project=" + project + "&errors=true" }),
  });
});

test("a saved search is removed by its button", async () => {
  api.mockResolvedValue(undefined);
  renderSaved();
  fireEvent.click(screen.getByRole("button", { name: "Saved searches" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove saved search Errors" }));
  expect((await screen.findByRole("status")).textContent).toBe("Search removed.");
  expect(api).toHaveBeenCalledWith("/api/saved-searches/" + project + "/s1", { method: "DELETE" });
});
