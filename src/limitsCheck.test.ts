import { describe, expect, it } from "vitest";
import { CHECK_EVERY_MS, LOW_EVERY_MS, wantsCheck, wantsLook } from "./limitsCheck";
import type { Prefs } from "./prefs";

const prefs = (claude: string, on = true) => ({ claudeLimits: on, plans: { claude, codex: "", cursor: "" } }) as unknown as Prefs;
const working = { sessions: [{ agent: "claude" as const }], usage: {} };
const NOW = 10 * CHECK_EVERY_MS;

describe("asking Claude Code for its limits", () => {
  it("asks while Claude Code works on a subscription, at most every 15 minutes", () => {
    expect(wantsCheck(working, prefs("max5"), NOW, 0)).toBe(true);
    expect(wantsCheck(working, prefs("max5"), NOW, NOW - CHECK_EVERY_MS + 1)).toBe(false);
    expect(wantsCheck(working, prefs("max5"), NOW, NOW - CHECK_EVERY_MS)).toBe(true);
  });

  it("never asks where it could cost money, or when nothing's happening", () => {
    expect(wantsCheck(working, prefs("api"), NOW, 0)).toBe(false); // an API key pays per request
    expect(wantsCheck(working, prefs(""), NOW, 0)).toBe(false); // no plan, and no limits ever reported
    expect(wantsCheck({ sessions: [{ agent: "codex" }], usage: {} }, prefs("max5"), NOW, 0)).toBe(false);
    expect(wantsCheck(working, prefs("max5", false), NOW, 0)).toBe(false); // switched off
  });

  it("looks more often, for free, while a limit is low", () => {
    const at = (leftPct: number) => ({ ...working, usage: { claude: { fiveHour: { leftPct, resetsAt: NOW + 1 } } } });
    expect(wantsLook(at(6), prefs("max5"), NOW, NOW - LOW_EVERY_MS)).toBe(true);
    expect(wantsLook(at(6), prefs("max5"), NOW, NOW - LOW_EVERY_MS + 1)).toBe(false);
    expect(wantsLook(at(60), prefs("max5"), NOW, 0)).toBe(false);
    expect(wantsLook(at(6), prefs("max5", false), NOW, 0)).toBe(false); // switched off
    expect(wantsLook({ ...at(6), sessions: [] }, prefs("max5"), NOW, 0)).toBe(false); // nothing's happening
  });

  it("counts limits Claude Code reported before as a subscription", () => {
    const reported = { ...working, usage: { claude: { fiveHour: { leftPct: 60, resetsAt: NOW + 1 } } } };
    expect(wantsCheck(reported, prefs(""), NOW, 0)).toBe(true);
  });
});
