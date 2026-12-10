// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import type { UiContainer, UiNode } from "@/components/auth/kratos-types";
import { AccountSettings } from "./account";

afterEach(cleanup);

const input = (group: string, name: string, type: string, extra: Partial<UiNode["attributes"]> = {},
  label?: [number, string, Record<string, unknown>?], messages: UiNode["messages"] = []): UiNode => ({
  type: "input", group, messages,
  attributes: { node_type: "input", name, type, ...extra },
  meta: label ? { label: { id: label[0], text: label[1], type: "info", context: label[2] } } : {},
});

// A Kratos v26 settings flow: TOTP not linked (with a wrong code), backup codes just generated,
// one security key and one passkey.
const flow: UiContainer = {
  action: "http://localhost:3000/.ory/self-service/settings?flow=1", method: "POST",
  messages: [{ id: 1050001, text: "Your changes have been saved!", type: "success" }],
  nodes: [
    input("default", "csrf_token", "hidden", { value: "token" }),
    input("profile", "traits.email", "email", { value: "owner@acme.io" }),
    input("profile", "method", "submit", { value: "profile" }, [1070003, "Save"]),
    input("password", "password", "password", { required: true }, [1070001, "Password"]),
    input("password", "method", "submit", { value: "password" }, [1070003, "Save"]),
    { type: "img", group: "totp", messages: [], meta: { label: { id: 1050005, text: "Authenticator app QR code", type: "info" } },
      attributes: { node_type: "img", id: "totp_qr", src: "data:image/png;base64,AAAA", width: 256, height: 256 } },
    { type: "text", group: "totp", messages: [], meta: {},
      attributes: { node_type: "text", id: "totp_secret_key", text: { id: 1050006, text: "JBSWY3DPEHPK3PXP", type: "info" } } },
    input("totp", "totp_code", "text", {}, [1070006, "Verify code"],
      [{ id: 4000008, text: "The provided authentication code is invalid, please try again.", type: "error" }]),
    input("totp", "method", "submit", { value: "totp" }, [1070003, "Save"]),
    { type: "text", group: "lookup_secret", messages: [], meta: {}, attributes: { node_type: "text", id: "lookup_secret_codes",
      text: { id: 1050015, text: "8vkz3ufm, wq7n2hxa", type: "info", context: { secrets: [
        { id: 1050009, text: "8vkz3ufm", type: "info" }, { id: 1050014, text: "Used", type: "info", context: { used_at: "2026-11-01T00:00:00Z" } },
        { id: 1050009, text: "wq7n2hxa", type: "info" },
      ] } } } },
    input("lookup_secret", "lookup_secret_confirm", "submit", { value: true }, [1050011, "Confirm backup recovery codes"]),
    { type: "script", group: "webauthn", messages: [], meta: {}, attributes: { src: "/.ory/.well-known/ory/webauthn.js" } },
    input("webauthn", "webauthn_remove", "submit", { value: "key-1" },
      [1050018, "Remove security key", { display_name: "YubiKey 5C", added_at: "2026-11-03T10:00:00Z" }]),
    input("webauthn", "webauthn_register_displayname", "text", {}, [1050013, "Name of the security key"]),
    input("webauthn", "webauthn_register_trigger", "button", { value: "{}", onclickTrigger: "oryWebAuthnRegistration" }, [1050012, "Add security key"]),
    input("webauthn", "webauthn_register", "hidden", { value: "" }),
    input("passkey", "passkey_create_data", "hidden", { value: "{\"credentialOptions\":{}}" }),
    input("passkey", "passkey_remove", "submit", { value: "pk-1" },
      [1050020, "Remove passkey", { display_name: "MacBook Touch ID", added_at: "2026-10-14T10:00:00Z" }]),
    input("passkey", "passkey_register_trigger", "button", { onclickTrigger: "oryPasskeyRegistration" }, [1050019, "Add passkey"]),
    input("passkey", "passkey_register", "hidden", { value: "" }),
    input("passkey", "some_future_node", "text", {}, [1, "Something new"]),
  ],
};

test("every form posts to the flow with the CSRF token, and every Kratos node is drawn", () => {
  const { container } = render(<AccountSettings ui={flow} />);
  const forms = [...container.querySelectorAll("form")];
  expect(forms).toHaveLength(6); // profile, password, totp, backup codes, security keys, passkeys
  for (const form of forms) {
    expect(form.getAttribute("action")).toBe(flow.action);
    expect(form.getAttribute("method")).toBe("POST");
    expect(new FormData(form).get("csrf_token")).toBe("token");
  }
  for (const node of flow.nodes.filter((n) => n.type === "input" && n.group !== "default")) {
    expect(container.querySelector(`[name="${node.attributes.name}"]`), node.attributes.name).not.toBeNull();
  }
  expect(screen.getByRole("status").textContent).toContain("saved");
  expect(screen.getByRole("img", { name: "Authenticator app QR code" })).toBeTruthy();
  expect(screen.getByText("JBSW Y3DP EHPK 3PXP")).toBeTruthy();
  expect(screen.getByText("wq7n2hxa")).toBeTruthy();
  expect(screen.getByText("Added Nov 3, 2026")).toBeTruthy();
  expect(screen.getByLabelText("Email").getAttribute("name")).toBe("traits.email");
  expect(screen.getByLabelText("Something new")).toBeTruthy();
  // The page's script tag is FlowScripts' job, not the forms'.
  expect(container.querySelector("script")).toBeNull();
});

test("submit buttons keep Kratos's name and value, and each removal sits in its own group's form", () => {
  render(<AccountSettings ui={flow} />);
  const check = (name: string, button: string, value: string) => {
    const el = screen.getByRole("button", { name: button });
    expect(el.getAttribute("type")).toBe("submit");
    expect([el.getAttribute("name"), el.getAttribute("value")]).toEqual([name, value]);
    return el;
  };
  check("method", "Save email", "profile");
  check("method", "Change password", "password");
  check("method", "Verify and turn on", "totp");
  check("lookup_secret_confirm", "Save codes", "true");
  const key = check("webauthn_remove", "Remove YubiKey 5C", "key-1");
  const passkey = check("passkey_remove", "Remove MacBook Touch ID", "pk-1");
  expect(key.closest("form")!.querySelector('[name="webauthn_register"]')).not.toBeNull();
  expect(passkey.closest("form")!.querySelector('[name="passkey_create_data"]')).not.toBeNull();
});

test("blue buttons sit in footers, trigger buttons do not submit, and a wrong TOTP code opens setup", () => {
  const { container } = render(<AccountSettings ui={flow} />);
  const primaries = [...container.querySelectorAll('button[data-variant="default"]')];
  expect(primaries.map((b) => b.textContent)).toEqual(["Save email", "Change password", "Verify and turn on", "Save codes", "Add passkey"]);
  for (const button of primaries) expect(button.closest('[data-slot="card-footer"], [data-slot="panel-footer"]')).not.toBeNull();

  for (const name of ["webauthn_register_trigger", "passkey_register_trigger"]) {
    expect(container.querySelector(`[name="${name}"]`)!.getAttribute("type")).toBe("button");
  }
  expect(screen.getByRole("button", { name: /Set up/ }).getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector("#totp-setup")!.hasAttribute("hidden")).toBe(false);
  expect(screen.getByRole("alert").textContent).toContain("authentication code is invalid");
});

test("a linked authenticator shows On with a Turn off button, and missing groups draw no card", () => {
  const linked: UiContainer = { ...flow, messages: [], nodes: [
    flow.nodes[0],
    input("totp", "totp_unlink", "submit", { value: true }, [1050003, "Unlink TOTP Authenticator App"]),
  ] };
  render(<AccountSettings ui={linked} />);
  expect(screen.getByText("On")).toBeTruthy();
  const off = screen.getByRole("button", { name: "Turn off" });
  expect([off.getAttribute("name"), off.getAttribute("value")]).toEqual(["totp_unlink", "true"]);
  expect(screen.queryByText("Profile")).toBeNull();
  expect(screen.queryByText("Passkeys")).toBeNull();
});
