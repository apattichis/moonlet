import { describe, expect, it } from "vitest";
import { shouldTell } from "./updateCard";

const DAY = 86_400_000;

describe("the update card", () => {
  it("tells of a version you haven't heard of", () => {
    expect(shouldTell(null, "0.1.4", 0)).toBe(true);
    expect(shouldTell(`0.1.3|${DAY}`, "0.1.4", DAY + 1)).toBe(true);
  });
  it("comes back once a day until you restart", () => {
    expect(shouldTell(`0.1.4|${DAY}`, "0.1.4", DAY + 3_600_000)).toBe(false);
    expect(shouldTell(`0.1.4|${DAY}`, "0.1.4", 2 * DAY)).toBe(true);
  });
  it("reads the old record, which held only the version", () => {
    expect(shouldTell("0.1.4", "0.1.4", 5 * DAY)).toBe(true);
  });
});
