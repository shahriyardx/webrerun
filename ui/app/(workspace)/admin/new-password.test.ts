import { describe, expect, it } from "vitest";

import { newPassword } from "./forms";

describe("newPassword", () => {
  it("gives 12 easy-to-read letters and digits in groups of four", () => {
    const password = newPassword();
    expect(password).toMatch(/^[a-km-np-zA-HJ-NP-Z2-9]{4}-[a-km-np-zA-HJ-NP-Z2-9]{4}-[a-km-np-zA-HJ-NP-Z2-9]{4}$/);
    expect(password.length).toBeGreaterThanOrEqual(8);
  });

  it("is different every time", () => {
    const passwords = new Set(Array.from({ length: 50 }, newPassword));
    expect(passwords.size).toBe(50);
  });
});
