// @vitest-environment node
import { expect, it } from "vitest";
import { consent, identify, init, track } from "./index.js";

it("does nothing on the server", () => {
  expect(typeof window).toBe("undefined");
  expect(() => {
    init({ key: "pk_1", host: "https://rec.example.com" });
    identify({ id: "u1" });
    consent(true);
    track("signup", { plan: "pro" });
  }).not.toThrow();
});
