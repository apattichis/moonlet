import { describe, expect, it } from "vitest";
import { challengeFor, mondayOf, toGo, type Challenge } from "./challenge";
import { dateKey, daysAgo, Days, type DaySummary } from "./model";

function day(n: number, tasks: number, hours: number, parallel: number): DaySummary {
  return {
    date: dateKey(daysAgo(n)),
    agentMs: { claude: hours * 3_600_000 },
    tasks: { claude: tasks },
    sessions: { claude: 1 },
    output: { claude: 1000 },
    cost: { claude: 1 },
    provisional: false,
    hourMs: {},
    projects: [],
    maxParallel: parallel,
    approvals: 0,
    approvalMs: 0,
    fastestApprovalMs: 0,
    longestTurnMs: 0,
    longestTurnProject: "",
  };
}

const FLOOR: Record<Challenge["kind"], number> = { tasks: 5, days: 3, hours: 2, parallel: 2 };

describe("the weekly challenge", () => {
  it("starts each week on a Monday", () => {
    const m = mondayOf(new Date(2026, 11, 4, 9));
    expect([m.getDay(), m.getDate(), m.getHours()]).toEqual([1, 30, 12]);
  });

  it("gives someone new a small first goal", () => {
    const c = challengeFor(new Days([]), mondayOf(new Date()));
    expect(c.goal).toBe(FLOOR[c.kind]);
    expect(c.met).toBe(false);
  });

  it("counts a week you made, whatever its kind", () => {
    // A busy fortnight two weeks back, after a quiet month: every kind of goal is within reach and made.
    const days = new Days(Array.from({ length: 15 }, (_, i) => day(7 + i, 3, 1, 3)));
    const c = challengeFor(days, mondayOf(daysAgo(14)));
    expect(c.met).toBe(true);
  });

  it("says what's left in plain words", () => {
    expect(toGo({ kind: "tasks", title: "", goal: 8, done: 5, met: false })).toBe("3 more tasks");
    expect(toGo({ kind: "days", title: "", goal: 4, done: 3, met: false })).toBe("1 more day");
    expect(toGo({ kind: "hours", title: "", goal: 5, done: 4.4, met: false })).toBe("36 more minutes");
    expect(toGo({ kind: "parallel", title: "", goal: 3, done: 2, met: false })).toBe("1 more agent at once");
  });
});
