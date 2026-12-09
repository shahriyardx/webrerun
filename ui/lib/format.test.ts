import { expect, test } from "vitest";
import { duration } from "./format";

test("a recording from a fast browser clock displays zero duration", () => {
  expect(duration(-86_400_000)).toBe("0s");
});
