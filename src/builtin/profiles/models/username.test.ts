import { describe, expect, test } from "bun:test";
import { isValidUsername, suggestUsername } from "./profiles";

describe("usernames", () => {
  test("accepts lowercase kebab-case of 3–32 characters", () => {
    expect(isValidUsername("ada")).toBe(true);
    expect(isValidUsername("ada-lovelace")).toBe(true);
    expect(isValidUsername("ab")).toBe(false);
    expect(isValidUsername("Ada")).toBe(false);
    expect(isValidUsername("ada--l")).toBe(false);
    expect(isValidUsername("-ada")).toBe(false);
    expect(isValidUsername("a".repeat(33))).toBe(false);
  });

  test("suggests one from a name", () => {
    expect(suggestUsername("Ada Lovelace!")).toBe("ada-lovelace");
    expect(suggestUsername("Åsa Öberg")).toBe("asa-oberg");
    expect(suggestUsername("  --  ")).toBe("");
  });
});
