// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));

import ConnectPage from "./page";

const assign = vi.fn();
const search = "?response_type=code&client_id=c1&redirect_uri=http%3A%2F%2Flocalhost%3A5000%2Fcb&state=s1&code_challenge=" + "a".repeat(43) + "&code_challenge_method=S256";

afterEach(() => {
  cleanup();
  api.mockReset();
  assign.mockClear();
  vi.unstubAllGlobals();
});

function open(query = search, host = "localhost:5000") {
  vi.stubGlobal("location", { ...window.location, assign });
  api.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/oauth/client?")) return { name: "Claude Code", redirect_host: host, local: host.startsWith("localhost") };
    if (path === "/api/me") return { traits: { email: "me@example.test" } };
    if (path === "/api/oauth/approve") return { redirect: "http://localhost:5000/cb?code=x" };
    throw new Error("Unexpected API request " + path);
  });
  render(<RouterProvider router={createMemoryRouter([{ path: "/connect", Component: ConnectPage }], { initialEntries: ["/connect" + query] })} />);
}

test("allow sends the ticked choices and returns to the tool", async () => {
  open();
  expect(await screen.findByRole("heading", { name: "Connect Claude Code" })).toBeTruthy();
  expect((screen.getByRole("checkbox", { name: /Read/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Delete/ }));
  fireEvent.click(screen.getByRole("button", { name: "Allow" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("http://localhost:5000/cb?code=x"));
  expect(await screen.findByRole("heading", { name: "Connected" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  const body = JSON.parse(api.mock.calls.find(([path]) => path === "/api/oauth/approve")![1].body);
  expect(body).toMatchObject({ client_id: "c1", state: "s1", code_challenge_method: "S256", allow: true, scopes: ["read", "change"] });
});

test("deny tells the tool no", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Deny" }));
  await waitFor(() => expect(assign).toHaveBeenCalled());
  expect(JSON.parse(api.mock.calls.find(([path]) => path === "/api/oauth/approve")![1].body).allow).toBe(false);
});

test("a request that is not a code request is refused", async () => {
  open("?client_id=c1");
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
});

test("a tool that sends access to another site gets a warning", async () => {
  open(search, "evil.example");
  expect(await screen.findByText(/a link from someone else may not be what it says/)).toBeTruthy();
  expect(screen.getByText("evil.example")).toBeTruthy();
});
