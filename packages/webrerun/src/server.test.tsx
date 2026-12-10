// @vitest-environment node
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { consent, identify, init, track } from "./index.js";
import { WebRerun } from "./react.js";

it("does nothing on the server", () => {
  expect(typeof window).toBe("undefined");
  expect(() => {
    init({ key: "pk_1", host: "https://rec.example.com" });
    identify({ id: "u1" });
    consent(true);
    track("signup", { plan: "pro" });
  }).not.toThrow();
});

it("renders nothing on the server", () => {
  expect(renderToString(<WebRerun projectKey="pk_1" host="https://rec.example.com" />)).toBe("");
});
