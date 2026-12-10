// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { FlowForm } from "./flow-form";
import type { UiContainer, UiNode } from "./kratos-types";

afterEach(cleanup);

const input = (group: string, name: string, type: string, extra: Partial<UiNode["attributes"]> = {}, label?: [number, string]): UiNode => ({
  type: "input", group, messages: [],
  attributes: { node_type: "input", name, type, ...extra },
  meta: label ? { label: { id: label[0], text: label[1], type: "info" } } : {},
});

// Node order as Kratos v26 sends a login flow with password and passkey on.
const login: UiContainer = {
  action: "http://localhost:3000/.ory/self-service/login?flow=1", method: "POST",
  messages: [{ id: 4000006, text: "The provided credentials are invalid.", type: "error" }],
  nodes: [
    input("default", "csrf_token", "hidden", { value: "token" }),
    input("default", "identifier", "text", { required: true, autocomplete: "username webauthn" }, [1070004, "ID"]),
    { type: "script", group: "webauthn", messages: [], meta: {}, attributes: { src: "/.ory/.well-known/ory/webauthn.js" } },
    input("passkey", "passkey_login_trigger", "button", { onclickTrigger: "oryPasskeyLogin" }, [1010021, "Sign in with passkey"]),
    input("passkey", "passkey_login", "hidden", { onloadTrigger: "oryPasskeyLoginAutocompleteInit" }),
    input("passkey", "passkey_challenge", "hidden", { value: { publicKey: { challenge: "abc" } } }),
    input("password", "password", "password", { required: true }, [1070001, "Password"]),
    input("password", "method", "submit", { value: "password" }, [1010022, "Sign in with password"]),
  ],
};

test("login posts every Kratos field, with password first and passkey as the quiet alternative", () => {
  const { container } = render(<FlowForm ui={login} />);
  const form = container.querySelector("form")!;
  expect(form.getAttribute("action")).toBe(login.action);
  expect(form.getAttribute("method")).toBe("POST");
  expect(screen.getByRole("alert").textContent).toContain("invalid");

  // Kratos's "ID" label reads as "Email" here.
  expect(screen.getByLabelText("Email").getAttribute("name")).toBe("identifier");
  const data = new FormData(form);
  expect(data.get("csrf_token")).toBe("token");
  expect(JSON.parse(String(data.get("passkey_challenge")))).toEqual({ publicKey: { challenge: "abc" } });

  const submit = screen.getByRole("button", { name: "Sign in with password" });
  const passkey = screen.getByRole("button", { name: "Sign in with passkey" });
  expect(submit.getAttribute("type")).toBe("submit");
  expect(submit.getAttribute("data-variant")).toBe("default");
  expect(passkey.getAttribute("type")).toBe("button");
  expect(passkey.getAttribute("data-variant")).toBe("outline");
  // Password fields and the sign-in button come before the passkey button.
  const order = [...form.querySelectorAll("input:not([type=hidden]), button")].map((el) => el.getAttribute("name"));
  expect(order).toEqual(["identifier", "password", "method", "passkey_login_trigger"]);
  // The script is drawn by FlowScripts, once per page, not inside the form.
  expect(form.querySelector("script")).toBeNull();
});

test("settings draws one method per form and marks removal buttons as destructive", () => {
  const settings: UiContainer = {
    action: "/settings", method: "POST", nodes: [
      input("default", "csrf_token", "hidden", { value: "token" }),
      input("password", "password", "password", {}, [1070001, "Password"]),
      input("password", "method", "submit", { value: "password" }, [1050001, "Save"]),
      input("totp", "totp_unlink", "submit", { value: true }, [1050003, "Unlink TOTP Authenticator App"]),
    ],
  };
  const { container } = render(<FlowForm ui={settings} groups={["totp"]} />);
  const form = container.querySelector("form")!;
  expect(new FormData(form).get("csrf_token")).toBe("token");
  expect(form.querySelector('[name="password"]')).toBeNull();
  const unlink = screen.getByRole("button", { name: "Unlink TOTP Authenticator App" });
  expect(unlink.getAttribute("data-variant")).toBe("destructive");
  expect(unlink.getAttribute("value")).toBe("true");
});
