import { describe, expect, it } from "vitest";
import { leanLine, leanResult, mixLine, weekMix } from "./lean";
import { dateKey, daysAgo, Days, type DaySummary, type Mix } from "./model";

/** A day `n` days ago: Claude Code finished `tasks` tasks and wrote `output` tokens. */
function day(n: number, tasks: number, output: number, mix?: Mix): DaySummary {
  return {
    date: dateKey(daysAgo(n)),
    agentMs: { claude: 3_600_000 },
    tasks: { claude: tasks },
    sessions: { claude: 1 },
    output: { claude: output },
    cost: { claude: 1 },
    mix: mix && { claude: mix },
    provisional: false,
    hourMs: {},
    projects: [],
    maxParallel: 1,
    approvals: 0,
    approvalMs: 0,
    fastestApprovalMs: 0,
    longestTurnMs: 0,
    longestTurnProject: "",
  };
}
const today = dateKey(daysAgo(0));
const sinceDaysAgo = (n: number) => dateKey(daysAgo(n));

describe("where the tokens go", () => {
  const mix = (input: number, cacheRead: number, cacheWrite: number, output: number, value: number[]): Mix => ({ input, cacheRead, cacheWrite, output, value });

  it("adds up the last seven days only, weighing each kind by its price", () => {
    const days = new Days([
      day(0, 1, 0, mix(1_000, 900_000, 20_000, 5_000, [5, 45, 12.5, 12.5])),
      day(6, 1, 0, mix(1_000, 100_000, 0, 5_000, [5, 5, 0, 12.5])),
      day(7, 1, 0, mix(9e9, 0, 0, 0, [9e9, 0, 0, 0])), // eight days back: outside the week
    ]);
    const m = weekMix(days, "claude", today);
    expect(m.tokens).toEqual([2_000, 1_000_000, 20_000, 10_000]);
    expect(m.byValue).toBe(true);
    expect(m.share[1]).toBeCloseTo(50 / 97.5);
    expect(mixLine("claude", m, "CLAUDE.md")).toBe(
      "Most of Claude Code's use is reading: every turn reads the whole conversation again. A fresh session for each new task and a shorter CLAUDE.md cut that part; shorter answers trim the 26% that's writing.",
    );
  });

  it("falls back to token counts where there's no price", () => {
    const m = weekMix(new Days([day(0, 1, 0, mix(0, 0, 0, 100, [0, 0, 0, 0]))]), "claude", today);
    expect(m.byValue).toBe(false);
    expect(m.share).toEqual([0, 0, 0, 1]);
    expect(mixLine("claude", m)).toBe("100% of Claude Code's use is writing answers and code, the part Lean answers trims.");
    // Without a price list at all (Cursor's own models), counts are all there is.
    expect(weekMix(new Days([day(0, 1, 0, mix(10, 0, 0, 10, [1, 0, 0, 1]))]), "claude", today, false).byValue).toBe(false);
  });

  it("is empty for an older core that doesn't report the split", () => {
    expect(weekMix(new Days([day(0, 3, 900)]), "claude", today).total).toBe(0);
  });
});

describe("measuring Lean answers", () => {
  // Two weeks at 3 tasks and 3,000 tokens a day, then Lean answers, then a week at 3 tasks and 1,800 tokens.
  const before = Array.from({ length: 14 }, (_, i) => day(8 + i, 3, 3_000));
  const switchDay = day(7, 3, 99_999); // holds both kinds of answer, so it's left out
  const after = Array.from({ length: 7 }, (_, i) => day(i, 3, 1_800));

  it("compares output per task across the two weeks either side, leaving out the day it went on", () => {
    const r = leanResult(new Days([...before, switchDay, ...after]), "claude", sinceDaysAgo(7));
    expect(r).toMatchObject({ before: 1_000, after: 600, tasksBefore: 42, tasksAfter: 21, enough: true });
    expect(r.change).toBeCloseTo(-0.4);
    expect(leanLine(r, sinceDaysAgo(7))).toBe("600 output tokens a task, down from 1.0k: 40% fewer than the two weeks before.");
  });

  it("waits for enough tasks before saying anything", () => {
    const r = leanResult(new Days([...before, switchDay, ...after.slice(0, 2)]), "claude", sinceDaysAgo(7));
    expect(r.enough).toBe(false);
    expect(leanLine(r, sinceDaysAgo(7))).toMatch(/once 20 tasks are done: 6 so far\.$/);
  });

  it("says so when there's no before to compare with", () => {
    const r = leanResult(new Days(after), "claude", sinceDaysAgo(10));
    expect(r.tasksBefore).toBe(0);
    expect(leanLine(r, sinceDaysAgo(10))).toMatch(/weren't enough tasks in the two weeks before/);
  });

  it("doesn't call it a saving when output went up", () => {
    const worse = Array.from({ length: 7 }, (_, i) => day(i, 3, 3_300));
    const r = leanResult(new Days([...before, ...worse]), "claude", sinceDaysAgo(7));
    expect(leanLine(r, sinceDaysAgo(7))).toBe("1.1k output tokens a task, against 1.0k before: no saving yet.");
  });
});
