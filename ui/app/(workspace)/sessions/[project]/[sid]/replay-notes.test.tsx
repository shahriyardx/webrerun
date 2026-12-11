// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));

import { ApiError } from "@/lib/http";
import { ReplayNotes } from "./replay-notes";

afterEach(() => { cleanup(); api.mockReset(); });

const collection = "/api/sessions/aaaa00000000/abcdefghijklmnop/notes";
const note = { id: "n1", offset_ms: 4000, text: "Checkout stalls", author: "maya@example.test", created_at: 0 };
const renderNotes = () => render(<ReplayNotes project="aaaa00000000" sid="abcdefghijklmnop" notes={[note]} canWrite
  time={12_000} seek={() => undefined} share={() => undefined} />);

test("an empty note shows an error under the box that clears as you type", async () => {
  api.mockResolvedValue(undefined);
  renderNotes();
  const text = screen.getByRole("textbox", { name: "Replay note" });
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  expect((await screen.findByText("Write a note first.")).id).toBe("replay-note-error");
  expect(text.getAttribute("aria-invalid")).toBe("true");
  expect(api).not.toHaveBeenCalled();
  fireEvent.change(text, { target: { value: "Review this checkout." } });
  await waitFor(() => expect(screen.queryByText("Write a note first.")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  expect((await screen.findByRole("status")).textContent).toBe("Note added.");
  expect(api).toHaveBeenCalledWith(collection, { method: "POST", body: JSON.stringify({ text: "Review this checkout.", offset_ms: 12_000 }) });
  expect(text).toHaveProperty("value", "");
});

test("a failed add keeps the text and shows the server's message", async () => {
  api.mockRejectedValue(new ApiError(409, "remove a note before adding another"));
  renderNotes();
  const text = screen.getByRole("textbox", { name: "Replay note" });
  fireEvent.change(text, { target: { value: "One more" } });
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  expect((await screen.findByRole("status")).textContent).toBe("remove a note before adding another");
  expect(text).toHaveProperty("value", "One more");
});

test("a note is deleted by its button", async () => {
  api.mockResolvedValue(undefined);
  renderNotes();
  fireEvent.click(screen.getByRole("button", { name: "Delete note" }));
  expect((await screen.findByRole("status")).textContent).toBe("Note deleted.");
  expect(api).toHaveBeenCalledWith(collection + "/n1", { method: "DELETE" });
});
