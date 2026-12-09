import type { OryClientConfiguration } from "@ory/elements-react";

export const sessionCookie = "ory_kratos_session";

export function appOrigin() {
  return new URL(process.env.WR_UI_ORIGIN ?? "http://localhost:3000").origin;
}

export function oryConfig(): OryClientConfiguration {
  return {
    sdk: { url: appOrigin() + "/.ory" },
    project: {
      name: "WebRerun",
      default_redirect_url: "/sessions",
      login_ui_url: "/login",
      registration_ui_url: "/login",
      registration_enabled: false,
      settings_ui_url: "/settings",
      recovery_ui_url: "/recovery",
      recovery_enabled: true,
      verification_ui_url: "/verification",
      verification_enabled: true,
      error_ui_url: "/error",
    },
  };
}

export function browserFlow<T extends object>(flow: T) {
  return { ...flow, ory_base_url: appOrigin() + "/.ory" };
}
