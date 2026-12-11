// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, expect, test } from "vitest";

import { WorkspaceNav } from "./workspace-nav";

afterEach(cleanup);

function Where() {
  const { pathname, search } = useLocation();
  return <output aria-label="Location">{pathname + search}</output>;
}

test("quick search opens the project's sessions for that user and empties itself", async () => {
  render(<MemoryRouter initialEntries={["/overview?project=aaaa00000000"]}>
    <WorkspaceNav projects={[{ id: "aaaa00000000", name: "Storefront" }]} email="owner@example.test" role="owner" />
    <Where />
  </MemoryRouter>);
  const search = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search sessions by user" });
  fireEvent.change(search, { target: { value: " maya@example.test " } });
  fireEvent.submit(search.form!);
  await waitFor(() => expect(screen.getByRole("status", { name: "Location" }).textContent)
    .toBe("/sessions?project=aaaa00000000&user=maya%40example.test"));
  expect(search.value).toBe("");
});
