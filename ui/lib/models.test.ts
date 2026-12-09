import { expect, test } from "vitest";
import { sessionPath } from "./models";

test("sessionPath accepts only API-shaped ids and answers 404 otherwise", () => {
  expect(sessionPath("0123456789ab", "abcdefABCDEF01_-")).toBe("0123456789ab/abcdefABCDEF01_-");
  for (const [project, session] of [["..", "abcdefABCDEF0123"], ["0123456789ab", ".."], ["0123456789AB", "abcdefABCDEF0123"],
    ["0123456789ab", "short"], ["0123456789ab", "a".repeat(65)], ["0123456789ab", "abcdefABCDEF012/"]]) {
    expect(() => sessionPath(project, session)).toThrow(expect.objectContaining({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" }));
  }
});
