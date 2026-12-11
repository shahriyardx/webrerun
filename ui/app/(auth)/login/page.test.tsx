// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/http", async (load) => ({ ...await load<typeof import("@/lib/http")>(), api }));

import { ApiError } from "@/lib/http";
import LoginPage from "./page";

afterEach(() => {
  cleanup();
  api.mockReset();
  vi.unstubAllGlobals();
});

function renderLogin() {
  return render(
    <MemoryRouter initialEntries={["/login"]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup" element={<p>Setup page</p>} />
        <Route path="/sessions" element={<p>Sessions page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function answer(routes: Record<string, unknown>) {
  api.mockImplementation(async (path: string) => {
    if (!(path in routes)) throw new Error("Unexpected API request " + path);
    const value = routes[path];
    if (value instanceof Error) throw value;
    return value;
  });
}

function signIn(email: string, password: string) {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

test("a first run goes to setup", async () => {
  answer({ "/auth/setup": { needed: true } });
  renderLogin();
  await screen.findByText("Setup page");
});

test("email and password sign in and land on Sessions", async () => {
  answer({ "/auth/setup": { needed: false }, "/auth/login": { id: "u1" } });
  renderLogin();
  signIn("owner@example.test", "correct horse");
  await screen.findByText("Sessions page");
  expect(api).toHaveBeenCalledWith("/auth/login", {
    method: "POST", body: JSON.stringify({ email: "owner@example.test", password: "correct horse" }),
  });
});

test("a wrong password shows the server's message and stays on the page", async () => {
  answer({ "/auth/setup": { needed: false }, "/auth/login": new ApiError(401, "wrong email or password") });
  renderLogin();
  signIn("owner@example.test", "nope nope");
  expect((await screen.findByRole("alert")).textContent).toContain("wrong email or password");
  expect(screen.queryByText("Sessions page")).toBeNull();
});

test("the passkey button is hidden when the browser cannot use passkeys", async () => {
  answer({ "/auth/setup": { needed: false } });
  vi.stubGlobal("PublicKeyCredential", undefined);
  renderLogin();
  await screen.findByRole("button", { name: "Sign in" });
  expect(screen.queryByRole("button", { name: "Sign in with passkey" })).toBeNull();
});

test("a passkey signs in with the server's options and sends the credential back", async () => {
  const options = { publicKey: { challenge: "abc", rpId: "localhost" } };
  const credential = { toJSON: () => ({ id: "cred-1", type: "public-key" }) };
  const parse = vi.fn(() => ({ parsed: true }));
  const get = vi.fn(async () => credential);
  vi.stubGlobal("PublicKeyCredential", { parseRequestOptionsFromJSON: parse });
  vi.stubGlobal("navigator", { ...navigator, credentials: { get } });
  answer({
    "/auth/setup": { needed: false },
    "/auth/passkey/login/begin": options,
    "/auth/passkey/login/finish": { id: "u1" },
  });
  renderLogin();
  fireEvent.click(await screen.findByRole("button", { name: "Sign in with passkey" }));
  await screen.findByText("Sessions page");
  expect(parse).toHaveBeenCalledWith(options.publicKey);
  expect(get).toHaveBeenCalledWith({ publicKey: { parsed: true } });
  expect(api).toHaveBeenCalledWith("/auth/passkey/login/finish", { method: "POST", body: JSON.stringify({ id: "cred-1", type: "public-key" }) });
});
