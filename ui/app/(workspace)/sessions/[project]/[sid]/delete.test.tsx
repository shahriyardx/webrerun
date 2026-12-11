// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

const { deleteSession } = vi.hoisted(() => ({ deleteSession: vi.fn() }));
vi.mock("../../actions", () => ({ deleteSession }));

import { DeleteSession } from "./delete";

afterEach(() => { cleanup(); deleteSession.mockReset(); vi.restoreAllMocks(); });

const renderDelete = () => render(<MemoryRouter initialEntries={["/replay"]}>
  <Routes>
    <Route path="/replay" element={<DeleteSession project="aaaa00000000" sid="abcdefghijklmnop" live={false} />} />
    <Route path="/sessions" element={<p>Sessions page</p>} />
  </Routes>
</MemoryRouter>);

test("delete asks first and does nothing when cancelled", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  renderDelete();
  fireEvent.click(screen.getByRole("button", { name: "Delete session" }));
  await waitFor(() => expect(window.confirm).toHaveBeenCalled());
  expect(deleteSession).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Delete session" })).toHaveProperty("disabled", false);
});

test("a confirmed delete goes back to the project's sessions, and a failure is shown", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  deleteSession.mockResolvedValueOnce("live sessions cannot be deleted");
  renderDelete();
  fireEvent.click(screen.getByRole("button", { name: "Delete session" }));
  expect((await screen.findByRole("alert")).textContent).toBe("live sessions cannot be deleted");
  deleteSession.mockResolvedValueOnce("");
  fireEvent.click(screen.getByRole("button", { name: "Delete session" }));
  await screen.findByText("Sessions page");
  expect(deleteSession).toHaveBeenCalledWith("aaaa00000000", "abcdefghijklmnop");
});
