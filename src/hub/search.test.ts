import { describe, expect, it } from "vitest";
import { edits, matches } from "./search";

const battery = "Lighter motion on battery. Orbits step 30 times a second. power saving laptop";
const sound = "Sound. Glass, Chime, Orbit or off. volume mute audio";

describe("settings search", () => {
  it("finds a setting by the start of a word, or a part of one", () => {
    expect(matches("batt", battery)).toBe(true);
    expect(matches("motion", battery)).toBe(true);
    expect(matches("aving", battery)).toBe(true);
  });

  it("forgives small typos", () => {
    expect(matches("notifcations", "Notifications")).toBe(true);
    expect(matches("shorcut", "Shortcuts")).toBe(true);
    expect(matches("baterry", battery)).toBe(true);
  });

  it("finds a setting by the other words people use for it", () => {
    expect(matches("mute", sound)).toBe(true);
    expect(matches("volume", sound)).toBe(true);
  });

  it("needs every word you typed", () => {
    expect(matches("sound battery", sound)).toBe(false);
    expect(matches("glass chime", sound)).toBe(true);
  });

  it("never matches noise, and short words only exactly", () => {
    expect(matches("xyzzy", sound)).toBe(false);
    expect(matches("dak", "Dark theme")).toBe(false);
    expect(matches("", sound)).toBe(true);
  });

  it("counts edits, swaps included, and stops early", () => {
    expect(edits("shortcut", "shortcut", 1)).toBe(0);
    expect(edits("shrotcut", "shortcut", 1)).toBe(1);
    expect(edits("abc", "xyzxyz", 1)).toBe(2);
  });
});
