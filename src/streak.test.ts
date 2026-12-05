import { describe, expect, it } from "vitest";
import { readPrefs } from "./prefs";
import { blankLedger, due, momentFor, moonPath, nextReward, phase, readLedger, toNextTrail, TRAILS, trailsFor, wearing, type StreakNow } from "./streak";

const streak = (current: number, more: Partial<StreakNow> = {}): StreakNow => ({ current, longest: current, freezes: Math.min(2, Math.floor(current / 7)), today: true, ...more });

describe("the moon that fills with the streak", () => {
  it("fills a little a day, is full on the seventh and starts over", () => {
    expect([1, 2, 6, 7, 8, 14, 15].map(phase)).toEqual([1, 2, 6, 7, 1, 7, 1]);
    expect(phase(0)).toBe(0);
  });

  it("draws nothing when new, half at half, all when full", () => {
    expect(moonPath(0, 10)).toBe("");
    // Half lit: the edge between light and dark is a straight line (an ellipse with no width).
    expect(moonPath(0.5, 10)).toContain("A0.00 10.00");
    expect(moonPath(1, 10)).toContain("A10.00 10.00");
    expect(moonPath(0.5, 10)).not.toMatch(/NaN/);
  });
});

describe("orbit trails", () => {
  it("come at 3, 7, 14, 30, 50, 100 and 365 days, after the one you start with", () => {
    expect(TRAILS.map((t) => t.days)).toEqual([0, 3, 7, 14, 30, 50, 100, 365]);
    expect(new Set(TRAILS.map((t) => t.id)).size).toBe(TRAILS.length);
  });

  it("are yours for good, by your longest streak", () => {
    expect(trailsFor(0).map((t) => t.id)).toEqual(["moonlight"]);
    expect(trailsFor(8)).toHaveLength(3);
    expect(trailsFor(400)).toHaveLength(8);
  });

  it("wears the newest until you pick one, and never one you haven't earned", () => {
    expect(wearing("latest", 8).days).toBe(7);
    expect(wearing("moonlight", 8).id).toBe("moonlight");
    expect(wearing("comet", 8).id).toBe("comet");
    expect(wearing("eclipse", 8).days).toBe(7);
    expect(wearing("gone", 2).id).toBe("moonlight");
  });

  it("is on the newest unless you chose", () => {
    expect(readPrefs().trail).toBe("latest");
    expect(readPrefs().streakMoments).toBe(true);
  });
});

describe("the moment", () => {
  it("says the day, how far the full moon is, and moves from yesterday's", () => {
    expect(momentFor(streak(5), 3)).toEqual({ day: 5, phase: 5, full: false, trail: undefined, line: "2 days to a full moon" });
    expect(momentFor(streak(6), 3).line).toBe("1 day to a full moon");
    expect(momentFor(streak(1), 0).line).toBe("A new streak");
  });

  it("looks ahead to a closer trail", () => {
    expect(momentFor(streak(2), 0).line).toBe("1 day to a new trail");
    expect(momentFor(streak(48, { longest: 48 }), 30).line).toBe("1 day to a full moon");
    expect(momentFor(streak(29, { longest: 29 }), 14).line).toBe("1 day to a new trail");
    // A streak that restarted: trails it has been past already aren't ahead of it.
    expect(momentFor(streak(2, { longest: 20 }), 14).line).toBe("5 days to a full moon");
  });

  it("a full moon gives the freeze", () => {
    expect(momentFor(streak(7), 7)).toMatchObject({ full: true, phase: 7, line: "Full moon. You earned a freeze." });
    expect(momentFor(streak(21), 14).line).toBe("Full moon. You hold 2 freezes.");
  });

  it("a new trail comes first, once", () => {
    const m = momentFor(streak(3), 0);
    expect([m.trail?.id, m.line]).toEqual(["comet", "New trail unlocked: Comet"]);
    expect(momentFor(streak(3), 3).trail).toBeUndefined();
    // Several at once (a first run with a history): the best of them.
    expect(momentFor(streak(16), 0).trail?.days).toBe(14);
    // Day 7 is both: the moon is full, and the trail is new.
    expect(momentFor(streak(7), 3)).toMatchObject({ full: true, line: "Full moon: a freeze and Moondust" });
  });

  it("says how far the next trail is, from where the streak is now", () => {
    expect(toNextTrail({ current: 3, longest: 3 })).toMatchObject({ trail: { id: "moondust" }, left: 4, of: 7 });
    // A streak that restarted has the whole way to go again.
    expect(toNextTrail({ current: 1, longest: 10 })).toMatchObject({ trail: { id: "twin" }, left: 13 });
    expect(toNextTrail({ current: 400, longest: 400 })).toBeUndefined();
  });

  it("knows what's next", () => {
    expect(nextReward(0)?.days).toBe(3);
    expect(nextReward(3)?.days).toBe(7);
    expect(nextReward(365)).toBeUndefined();
  });
});

describe("when it plays", () => {
  const l = blankLedger();
  it("once a day, with the day's first finished task", () => {
    expect(due(l, "2026-12-02", 0, true)).toBe(false);
    expect(due(l, "2026-12-02", 1, true)).toBe(true);
    expect(due({ ...l, day: "2026-12-02" }, "2026-12-02", 5, true)).toBe(false);
    expect(due({ ...l, day: "2026-12-01" }, "2026-12-02", 1, true)).toBe(true);
  });

  it("not when turned off", () => {
    expect(due(l, "2026-12-02", 1, false)).toBe(false);
  });

  it("reads a damaged memory as none", () => {
    expect(readLedger("{bad")).toEqual(blankLedger());
    expect(readLedger('{"day":5,"trail":"x"}')).toEqual(blankLedger());
    expect(readLedger('{"day":"2026-12-02","trail":7,"longest":9,"current":9}')).toEqual({ day: "2026-12-02", trail: 7, longest: 9, current: 9 });
  });
});
