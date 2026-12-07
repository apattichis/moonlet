import { describe, expect, it } from "vitest";
import type { Live } from "../live";
import type { Prefs } from "../prefs";
import { insights } from "./insights";
import { builderStyle, closest, firstTryOn, medals, rank, trackedTasks, type MedalId } from "./medals";
import { dateKey, daysAgo, Days, type DaySummary } from "./model";

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A day `n` days ago with a little Claude Code work, plus whatever the test sets. */
function day(n: number, extra: Partial<DaySummary> = {}): DaySummary {
  return {
    date: dateKey(daysAgo(n)),
    agentMs: { claude: 30 * MIN },
    tasks: { claude: 1 },
    sessions: { claude: 1 },
    output: { claude: 1000 },
    cost: { claude: 1 },
    provisional: false,
    hourMs: {},
    projects: [{ name: "app", agent: "claude", ms: 30 * MIN }],
    maxParallel: 1,
    approvals: 0,
    approvalMs: 0,
    fastestApprovalMs: 0,
    longestTurnMs: 0,
    longestTurnProject: "",
    ...extra,
  };
}

/** Days ago that had work, as a history. */
const history = (active: number[], extra: (n: number) => Partial<DaySummary> = () => ({})) => new Days(active.map((n) => day(n, extra(n))));
const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);
const prefs = (plans: Record<string, string> = {}) => ({ plans, approve: {} }) as unknown as Prefs;
const find = (days: Days, id: MedalId, p = prefs()) => medals(days, p).find((m) => m.id === id)!;

describe("streaks and freezes", () => {
  it("counts days in a row and earns a freeze every seven", () => {
    const s = history(range(6, 0)).streakInfo();
    expect(s.current).toBe(7);
    expect(s.freezes).toBe(1);
    expect(s.today).toBe(true);
  });

  it("spends a freeze on a day off instead of ending the streak", () => {
    // Seven days, a day off, then yesterday and today.
    const days = history([...range(9, 3), 1, 0]);
    const s = days.streakInfo();
    expect(s.current).toBe(9);
    expect(s.freezes).toBe(0);
    expect([...s.frozen]).toEqual([dateKey(daysAgo(2))]);
  });

  it("ends the streak on a day off with no freeze", () => {
    const s = history([6, 5, 4, 2, 1]).streakInfo();
    expect(s.current).toBe(2);
    expect(s.longest).toBe(3);
  });

  it("holds at most two freezes", () => {
    expect(history(range(21, 1)).streakInfo().freezes).toBe(2);
  });

  it("doesn't end a streak before today has had its chance", () => {
    const s = history(range(4, 1)).streakInfo();
    expect(s.current).toBe(4);
    expect(s.today).toBe(false);
  });

  it("remembers the first day each streak mark was reached", () => {
    const s = history(range(40, 0)).streakInfo();
    expect(dateKey(s.reached[7]!)).toBe(dateKey(daysAgo(34)));
    expect(dateKey(s.reached[30]!)).toBe(dateKey(daysAgo(11)));
    expect(s.reached[100]).toBeUndefined();
  });
});

describe("medals", () => {
  it("dates each tier from the first day it was reached", () => {
    const days = history([5, 3, 1], (n) => ({ maxParallel: n === 3 ? 2 : n === 1 ? 3 : 1 }));
    const m = find(days, "conductor");
    expect(m.level).toBe(2);
    expect(dateKey(m.tiers[0].earned!)).toBe(dateKey(daysAgo(3)));
    expect(dateKey(m.tiers[1].earned!)).toBe(dateKey(daysAgo(1)));
    expect(m.next?.at).toBe(5);
    expect(m.toNext).toBe("3 of 5 sessions at once");
    expect(m.progress).toBeCloseTo(0.6);
  });

  it("counts tasks and novels across the whole history", () => {
    const days = history(range(59, 0), () => ({ tasks: { claude: 1 }, output: { claude: 6_000 } }));
    expect(find(days, "shipped").level).toBe(1);
    expect(find(days, "novelist").level).toBe(1);
  });

  it("rewards fast answers only once there are enough of them", () => {
    // 25 answers in 30 days, 15 seconds on average: under 60s with 5+, under 20s with 20+, not under 8s.
    const days = history(range(4, 0), () => ({ approvals: 5, approvalMs: 5 * 15_000 }));
    const m = find(days, "unblocked");
    expect(m.level).toBe(2);
    expect(m.toNext).toBe("25 of 50 answers in 30 days");
  });

  it("keeps hidden medals hidden until they're earned", () => {
    const quiet = find(history([20, 19, 18, 10]), "comeback");
    expect(quiet.hidden).toBe(true);
    expect(quiet.level).toBe(0);
    const back = find(history([20, 19, 18, 10, 2, 1, 0]), "comeback");
    expect(back.level).toBe(1);
    expect(dateKey(back.tiers[0].earned!)).toBe(dateKey(daysAgo(0)));
    expect(find(history([3], () => ({ fastestApprovalMs: 1500 })), "zerowait").level).toBe(1);
  });

  it("needs a plan before Paid in full can start", () => {
    const days = history(range(9, 0), () => ({ cost: { claude: 30 } }));
    expect(find(days, "paid").toNext).toBe("Add your plan on Agents to start");
    // $300 of work against a $100 plan, whether or not the ten days cross a month's start.
    const paid = find(days, "paid", prefs({ claude: "max5" }));
    expect(paid.level).toBeGreaterThanOrEqual(1);
  });

  it("adds tiers up into an orbit rank", () => {
    const days = history(range(6, 0), (n) => ({ maxParallel: n === 0 ? 5 : 2, agentMs: { claude: HOUR, codex: HOUR, cursor: HOUR } }));
    const list = medals(days, prefs());
    const r = rank(list);
    expect(r.stars).toBeGreaterThanOrEqual(3 + 2 + 1);
    expect(r.name).not.toBe("Earth");
    expect(rank(list, 2).stars).toBe(r.stars + 2);
    expect(closest(list)?.hidden).toBe(false);
  });

  it("names a builder style from the strongest signal", () => {
    const days = history(range(9, 0), () => ({ maxParallel: 4 }));
    expect(builderStyle(days, days.streakInfo()).name).toBe("Orchestrator");
    expect(builderStyle(history([1]), history([1]).streakInfo()).name).toBe("Explorer");
  });
});

describe("insights", () => {
  const live = (left: number): Live => ({ sessions: [], limits: { claude: { fiveHour: { leftPct: left, resetsAt: Date.now() + HOUR } } }, tokensPerMinute: 0, pulse: [], tasksToday: 0, workingMsToday: 0, lastEvent: {}, hooksSeen: {}, recent: {} }) as unknown as Live;

  it("puts a plan limit running low first", () => {
    const days = history(range(5, 0));
    const list = medals(days, prefs());
    const out = insights(days, live(12), prefs(), list, days.streakInfo(), ["claude"]);
    expect(out[0].id).toBe("limit-claude");
    expect(out.length).toBeLessThanOrEqual(5);
  });

  it("always has something to say", () => {
    const days = new Days([]);
    const out = insights(days, live(90), prefs(), medals(days, prefs()), days.streakInfo(), []);
    expect(out.length).toBeGreaterThan(0);
  });
});

describe("handoff medals", () => {
  it("counts first-try tasks only on days corrections were counted", () => {
    // Twenty old days of four tasks each, from before corrections were counted: none of them is first-try.
    const old = history(range(40, 21), () => ({ tasks: { claude: 4 } }));
    expect(find(old, "firsttry").level).toBe(0);
    // Twelve days of three tasks, one corrected each: 24 first-try tasks.
    const days = history(range(11, 0), () => ({ tasks: { claude: 3 }, steered: 1, steersSpec: 1, rework: true }));
    const m = find(days, "firsttry");
    expect(m.level).toBe(1);
    expect(m.toNext).toBe("24 of 100 first-try tasks");
  });

  it("counts only the tasks done while fixes were counted, on the day you updated", () => {
    // Ten tasks, four of them after the update, one of those fixed: three of four on the first try, not nine of ten.
    const day = history(range(0, 0), () => ({ tasks: { claude: 10 }, tracked: 4, steered: 1, steersSpec: 1, rework: true }));
    const d = day.all[day.all.length - 1];
    expect([trackedTasks(d), firstTryOn(d)]).toEqual([4, 3]);
    // A day only an earlier Moonlet counted goes by all its tasks.
    const before = history(range(0, 0), () => ({ tasks: { claude: 10 }, steered: 1, rework: true }));
    expect(firstTryOn(before.all[before.all.length - 1])).toBe(9);
  });

  it("earns Clear ask for few fixes from an unclear ask, with enough tasks", () => {
    const few = history(range(9, 0), () => ({ tasks: { claude: 3 }, steersSpec: 0, steersAgent: 2, rework: true }));
    expect(find(few, "clearbrief").level).toBe(1); // 30 tasks, none corrected for the brief: bronze (20+ tasks)
    const lots = history(range(9, 0), () => ({ tasks: { claude: 3 }, steersSpec: 2, rework: true }));
    expect(find(lots, "clearbrief").level).toBe(0);
  });
});
