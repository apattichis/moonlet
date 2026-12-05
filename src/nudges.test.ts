import { describe, expect, it, vi } from "vitest";

// live.ts looks for Tauri on `window` as it loads.
vi.hoisted(() => {
  (globalThis as unknown as { window: object }).window ??= globalThis;
});

import type { Prefs } from "./prefs";
import { earnedKeys, medals } from "./hub/medals";
import { dateKey, daysAgo, Days, type DaySummary } from "./hub/model";
import type { Session } from "./types";
import { blank, candidates, choose, GAMMA, morning, recap, scores, step, streakWarning, untilMidnight, usualStart, whileAway, type Arm, type Ledger, type TemplateId, type Tick } from "./nudges";

const DAY = 86_400_000;
const NOW = new Date(2026, 10, 27, 18, 30).getTime();

function day(n: number, extra: Partial<DaySummary> = {}): DaySummary {
  return {
    date: dateKey(daysAgo(n)),
    agentMs: { claude: 3_600_000 },
    tasks: { claude: 2 },
    sessions: { claude: 1 },
    output: { claude: 1000 },
    cost: { claude: 1 },
    provisional: false,
    hourMs: {},
    projects: [{ name: "storefront", agent: "claude", ms: 3_600_000 }],
    maxParallel: 1,
    approvals: 0,
    approvalMs: 0,
    fastestApprovalMs: 0,
    longestTurnMs: 0,
    longestTurnProject: "",
    ...extra,
  };
}
const prefs = { plans: {}, approve: {} } as unknown as Prefs;

/** A repeatable stand-in for Math.random. */
function seeded(seed = 7) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

describe("the bandit", () => {
  it("scores untried templates alike and penalises a recent send, recovering by half every 15 days", () => {
    const s0 = scores(["streak", "comeback"], {}, NOW);
    expect(s0.get("streak")).toBeCloseTo(0);
    const fresh = scores(["streak", "comeback"], { streak: { sends: 0, opens: 0, last: NOW } }, NOW);
    expect(fresh.get("streak")).toBeCloseTo(-GAMMA);
    const later = scores(["streak", "comeback"], { streak: { sends: 0, opens: 0, last: NOW - 15 * DAY } }, NOW);
    expect(later.get("streak")).toBeCloseTo(-GAMMA / 2);
  });

  it("favours the template you open, without starving the others", () => {
    const arms: Partial<Record<TemplateId, Arm>> = { streak: { sends: 20, opens: 6, last: 0 }, comeback: { sends: 20, opens: 5, last: 0 } };
    const rand = seeded();
    const picks = Array.from({ length: 2000 }, () => choose(["streak", "comeback"], arms, NOW, rand));
    const streak = picks.filter((p) => p === "streak").length;
    // Opened a little more often, so drawn more often; the other still gets its turns while the evidence is thin.
    expect(streak).toBeGreaterThan(1000);
    expect(2000 - streak).toBeGreaterThan(150);
  });

  it("settles on the better template once the evidence is strong", () => {
    const arms: Partial<Record<TemplateId, Arm>> = { streak: { sends: 400, opens: 160, last: 0 }, comeback: { sends: 400, opens: 60, last: 0 } };
    const rand = seeded(3);
    const picks = Array.from({ length: 500 }, () => choose(["streak", "comeback"], arms, NOW, rand));
    expect(picks.filter((p) => p === "streak").length).toBeGreaterThan(490);
  });

  it("only draws from templates whose condition holds", () => {
    expect(choose([], {}, NOW)).toBeUndefined();
    expect(choose(["freeze"], {}, NOW)).toBe("freeze");
  });
});

describe("nudge conditions", () => {
  it("says how long is left today", () => {
    const at = (h: number, m = 0) => new Date(2026, 10, 27, h, m).getTime();
    expect(untilMidnight(at(18, 30))).toBe("5 hours");
    expect(untilMidnight(at(22, 59))).toBe("an hour");
    expect(untilMidnight(at(23, 40))).toBe("20 minutes");
  });

  it("warns about a streak at risk with what's at stake", () => {
    const streak = new Days([2, 1].map((n) => day(n))).streakInfo();
    const first = streakWarning(streak, new Date(2026, 10, 27, 18, 30).getTime(), false);
    expect(first.title).toBe("Your 2-day streak");
    expect(first.text).toBe("5 hours left today. One prompt keeps it going and unlocks Comet.");
    const last = streakWarning(streak, new Date(2026, 10, 27, 21, 30).getTime(), true);
    expect(last.title).toBe("Last chance for your 2-day streak");
    expect(last.text).toContain("It ends at midnight, 2 hours from now.");
  });

  it("gives the evening reminder once, then the last chance, apart from the day's nudge", () => {
    const days = new Days([3, 2, 1].map((n) => day(n)));
    const p = { ...prefs, nudges: true, quietFrom: 23, quietTo: 7, pausedUntil: 0, quietFullscreen: true } as Prefs;
    const seenMedals = earnedKeys(medals(days, p));
    const tick = (h: number, m = 0): Tick => ({ now: new Date(2026, 10, 27, h, m).getTime(), prefs: p, idleMs: 0, fullscreen: false, hubFocusAt: 0, hubHereAt: 0, sessions: [], showing: 0, usage: {}, doneToday: 0, agentMsToday: 0, seenMedals, rand: seeded() });
    // Already given the day's nudge in the morning: the streak still gets its say.
    let ledger: Ledger = { ...blank(), day: dateKey(new Date(2026, 10, 27)), medals: seenMedals };
    const evening = step(ledger, tick(18, 30), days);
    expect(evening.card?.title).toBe("Your 3-day streak");
    ledger = evening.ledger;
    expect(step(ledger, tick(19, 45), days).card).toBeUndefined();
    const late = step(ledger, tick(21, 40), days);
    expect(late.card?.title).toBe("Last chance for your 3-day streak");
    expect(step(late.ledger, tick(22, 50), days).card).toBeUndefined();
    // Before the evening, nothing.
    expect(step({ ...blank(), day: dateKey(new Date(2026, 10, 27)), medals: seenMedals }, tick(15), days).card).toBeUndefined();
  });

  it("invites you back after a quiet spell, naming your last project", () => {
    const days = new Days([6, 5].map((n) => day(n)));
    const back = candidates({ days, prefs, streak: days.streakInfo(), list: [], usage: {}, lows: {}, now: Date.now() }).find((n) => n.id === "comeback");
    expect(back?.text).toContain("storefront");
  });

  it("tells you a plan window reset, once it's full again", () => {
    const days = new Days([day(0)]);
    const reset = NOW - 3_600_000;
    const usage = { claude: { fiveHour: { leftPct: 100, resetsAt: NOW + 5 * 3_600_000 } } };
    const ids = candidates({ days, prefs, streak: days.streakInfo(), list: [], usage, lows: { claude: reset }, now: NOW }).map((n) => n.id);
    expect(ids).toContain("reset");
  });

  it("starts nudges around your usual hour, 10am until it knows", () => {
    expect(usualStart(new Days([day(1)]))).toBe(10);
    const at = (h: number) => ({ hourMs: { claude: Array.from({ length: 24 }, (_, i) => (i === h ? 60_000 : 0)) } });
    expect(usualStart(new Days([day(3, at(8)), day(2, at(9)), day(1, at(11))]))).toBe(9);
  });

  it("recaps last week, with its best day", () => {
    const monday = new Date();
    monday.setHours(12, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const daysBefore = (n: number) => Math.round((Date.now() - monday.getTime()) / DAY) + n;
    const days = new Days([day(daysBefore(3), { agentMs: { claude: 5 * 3_600_000 } }), day(daysBefore(5))]);
    const r = recap(days, Date.now());
    expect(r?.title).toBe("Your week");
    expect(r?.text).toContain("6h");
    expect(recap(new Days([]), Date.now())).toBeUndefined();
  });
});

describe("the weekly recap", () => {
  it("covers last Monday to last Sunday, never this week", () => {
    const sinceMonday = (new Date().getDay() + 6) % 7;
    const hours = (h: number) => ({ agentMs: { claude: h * 3_600_000 } });
    // An hour last Monday, two last Sunday, and five this Monday (which belongs to next week's recap).
    const days = new Days([day(sinceMonday + 7, hours(1)), day(sinceMonday + 1, hours(2)), day(sinceMonday, hours(5))]);
    const r = recap(days, Date.now());
    expect(r?.text).toContain("3h");
    expect(r?.text).toContain("Best day: Sunday");
  });
});

describe("moments", () => {
  const session = (agent: Session["agent"], status: Session["status"], since: number) => ({ id: agent + since, agent, project: "app", branch: "main", status, summary: "", seed: 1, since }) as Session;

  it("says which agents finished while you were away", () => {
    const back = Date.now();
    const away = back - 40 * 60_000;
    const done = [session("claude", "done", away + 60_000), session("codex", "done", away + 120_000), session("cursor", "done", away - 60_000)];
    // Two finished in one project.
    expect(whileAway(done, away, 2, 0)?.text).toBe("2 tasks finished in app.");
    // One finished, with a short summary of its own, and another agent waiting.
    const one = { ...done[0], project: "storefront", summary: "Fixed the flaky login test" };
    expect(whileAway([one], away, 1, 0)?.text).toBe("Claude Code finished in storefront. Fixed the flaky login test.");
    const asking = { ...done[2], status: "needs-you" as const };
    expect(whileAway([{ ...one, summary: "Finished" }, asking], away, 1, 0)?.text).toBe("Claude Code finished in storefront. Grok Build is waiting on you.");
    expect(whileAway([], away, 0, 25 * 60_000)?.text).toBe("Your agents worked 25m.");
    expect(whileAway([], away, 0, 60_000)).toBeUndefined();
  });

  it("opens the day with yesterday, and stays quiet after a day off", () => {
    const tuesday = new Date(2026, 11, 1, 9).getTime();
    expect(morning(new Days([day(1)]), tuesday)?.text).toBe("Yesterday: 1h of agent work, 2 tasks, mostly storefront.");
    expect(morning(new Days([day(3)]), tuesday)).toBeUndefined();
  });
});
