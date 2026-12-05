import { describe, expect, it, vi } from "vitest";

// live.ts looks for Tauri on `window` as it loads.
vi.hoisted(() => {
  (globalThis as unknown as { window: object }).window ??= globalThis;
});

import type { Prefs } from "./prefs";
import type { Session } from "./types";
import { dateKey, daysAgo, Days, type DaySummary } from "./hub/model";
import { AWAY_MS, blank, BURST_END_MS, GAP_MS, HUB_SHOWING_MS, MAX_A_DAY, step, type Ledger, type Tick } from "./nudges";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Today at a given hour, so the history (which counts from the real today) and the tick agree. */
const at = (h: number, m = 0) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime();
};
const NOW = at(14);

const prefs = { nudges: true, pausedUntil: 0, quietFrom: 22, quietTo: 8, quietFullscreen: true, plans: {}, approve: {} } as unknown as Prefs;
const session = (id: string, status: Session["status"], since: number, project = "storefront", agent: Session["agent"] = "codex") => ({ id, agent, project, branch: "main", status, summary: "", seed: 1, since }) as Session;
const tick = (over: Partial<Tick> = {}): Tick => ({ now: NOW, prefs, idleMs: 10_000, fullscreen: false, hubFocusAt: 0, hubHereAt: 0, sessions: [], showing: 0, usage: {}, doneToday: 0, agentMsToday: 0, seenMedals: [], rand: () => 0.5, ...over });
const ledger = (over: Partial<Ledger> = {}): Ledger => ({ ...blank(), medalCheckAt: NOW, day: dateKey(new Date(NOW)), ...over });
function day(n: number, extra: Partial<DaySummary> = {}): DaySummary {
  return { date: dateKey(daysAgo(n)), agentMs: { claude: HOUR }, tasks: { claude: 3 }, sessions: { claude: 1 }, output: { claude: 1000 }, cost: { claude: 1 }, provisional: false, hourMs: {}, projects: [{ name: "billing", agent: "claude", ms: HOUR }], maxParallel: 1, approvals: 0, approvalMs: 0, fastestApprovalMs: 0, longestTurnMs: 0, longestTurnProject: "", ...extra };
}
/** Run a tick the way the orb does: again with the history when the decision asks for it. */
const run = (l: Ledger, k: Tick, days = new Days([day(1), day(0)])) => {
  const r = step(l, k);
  return r.needHistory ? step(l, k, days) : r;
};

describe("when Moonlet's cards speak", () => {
  it("stays quiet while the hub is in front, and forgets what it would have said", () => {
    const r = run(ledger({ away: { since: NOW - 30 * MIN, done: 0, agentMs: 0 } }), tick({ hubHereAt: NOW - HUB_SHOWING_MS / 2, sessions: [session("a", "done", NOW - 10 * MIN)], doneToday: 1 }));
    expect(r.card).toBeUndefined();
    expect(r.ledger.away).toBeUndefined();
  });

  it("notes when you step away, and says nothing then", () => {
    const r = run(ledger(), tick({ idleMs: AWAY_MS + MIN }));
    expect(r.card).toBeUndefined();
    expect(r.ledger.away?.since).toBe(NOW - AWAY_MS - MIN);
  });

  it("tells you what finished when you come back after a while", () => {
    const r = run(ledger({ away: { since: NOW - 20 * MIN, done: 0, agentMs: 0 } }), tick({ sessions: [session("a", "done", NOW - 10 * MIN)], doneToday: 1 }));
    expect(r.card?.id).toBe("away");
    expect(r.card?.text).toBe("Codex finished in storefront.");
    expect(r.card?.mood).toBe("hello");
    expect(r.ledger.away).toBeUndefined();
    expect(r.ledger.cards).toEqual([NOW]);
  });

  it("lets a short break pass without a card", () => {
    const r = run(ledger({ away: { since: NOW - 10 * MIN, done: 0, agentMs: 0 } }), tick({ sessions: [session("a", "done", NOW - 5 * MIN)], doneToday: 1 }));
    expect(r.card).toBeUndefined();
    expect(r.ledger.away).toBeUndefined();
  });

  it("opens the first morning return with the brief, once", () => {
    const morning = at(8, 30);
    const first = run(ledger({ away: { since: morning - 9 * HOUR, done: 0, agentMs: 0 } }), tick({ now: morning }));
    expect(["Good morning", "Your week"]).toContain(first.card?.title);
    expect(first.card?.mood).toBe("sunrise");
    const later = run({ ...first.ledger, away: { since: morning + HOUR - 6 * HOUR, done: 0, agentMs: 0 }, cards: [] }, tick({ now: morning + HOUR }));
    expect(later.card?.title ?? "").not.toBe("Good morning");
  });

  it("still tells you about your return while agents work, but holds the daily nudge", () => {
    const busy = [session("w", "working", NOW - 5 * MIN, "app", "claude"), session("a", "done", NOW - 10 * MIN)];
    const back = run(ledger({ away: { since: NOW - 30 * MIN, done: 0, agentMs: 0 }, day: "" }), tick({ sessions: busy, doneToday: 1 }));
    expect(back.card?.id).toBe("away");
    const later = run({ ...back.ledger, cards: [] }, tick({ now: NOW + 2 * GAP_MS, sessions: busy }));
    expect(later.card).toBeUndefined();
  });

  it("wraps up a long stretch of agent work once it winds down", () => {
    const l = ledger({ burst: { start: NOW - 2 * HOUR, done: 0, agentMs: 0, lastWorking: NOW - BURST_END_MS - MIN } });
    const r = run(l, tick({ agentMsToday: 50 * MIN, doneToday: 6 }));
    expect(r.card?.id).toBe("wrap");
    expect(r.card?.text).toBe("50m of agent work, 6 tasks, mostly in billing.");
    expect(r.ledger.burst).toBeUndefined();
  });

  it("keeps to three cards a day, and spaces the ones that can wait", () => {
    const back = { away: { since: NOW - 30 * MIN, done: 0, agentMs: 0 } };
    const news = { sessions: [session("a", "done", NOW - 10 * MIN)], doneToday: 1 };
    const full = run(ledger({ ...back, cards: Array.from({ length: MAX_A_DAY }, (_, i) => NOW - (i + 2) * HOUR) }), tick(news));
    expect(full.card).toBeUndefined();
    // A return skips the spacing; a wrap-up waits for it.
    const recent = [NOW - 20 * MIN];
    expect(run(ledger({ ...back, cards: recent }), tick(news)).card?.id).toBe("away");
    const wrap = run(ledger({ cards: recent, burst: { start: NOW - 2 * HOUR, done: 0, agentMs: 0, lastWorking: NOW - BURST_END_MS - MIN } }), tick({ agentMsToday: 50 * MIN }));
    expect(wrap.card).toBeUndefined();
  });

  it("never talks over another card, when paused, in quiet hours, late or in full screen", () => {
    const back = ledger({ away: { since: NOW - 30 * MIN, done: 0, agentMs: 0 } });
    const news = { sessions: [session("a", "done", NOW - 10 * MIN)], doneToday: 1 };
    expect(run(back, tick({ ...news, showing: 1 })).card).toBeUndefined();
    expect(run(back, tick({ ...news, prefs: { ...prefs, pausedUntil: -1 } })).card).toBeUndefined();
    expect(run(back, tick({ ...news, prefs: { ...prefs, quietFrom: 13, quietTo: 15 } })).card).toBeUndefined();
    expect(run({ ...back, away: { since: at(22, 50) - 30 * MIN, done: 0, agentMs: 0 } }, tick({ ...news, now: at(23, 20) })).card).toBeUndefined();
    expect(run(back, tick({ ...news, fullscreen: true })).card).toBeUndefined();
  });

  it("forgets everything pending when you turn cards off", () => {
    const r = run(ledger({ away: { since: NOW - HOUR, done: 0, agentMs: 0 }, burst: { start: NOW - HOUR, done: 0, agentMs: 0, lastWorking: NOW } }), tick({ prefs: { ...prefs, nudges: false } }));
    expect(r.card).toBeUndefined();
    expect(r.ledger.away).toBeUndefined();
    expect(r.ledger.burst).toBeUndefined();
  });
});

describe("medals and the daily nudge", () => {
  const winning = new Days([day(1, { maxParallel: 3 }), day(0, { maxParallel: 3 })]);

  it("announces a medal earned while the hub was closed, or introduces them the first time", () => {
    const due = ledger({ medalCheckAt: 0 });
    expect(run(due, tick({ seenMedals: [] }), winning).card?.title).toBe("New medal");
    expect(run(due, tick({ seenMedals: null }), winning).card?.title).toBe("Your medals are here");
  });

  it("sends one nudge a day around your usual hour, and learns when you open it", () => {
    const quiet = new Days([day(5), day(4)]);
    const first = run(ledger({ day: "", medalCheckAt: NOW }), tick(), quiet);
    expect(first.card?.id).toBe("comeback");
    expect(first.ledger.pending?.id).toBe("comeback");
    const again = run({ ...first.ledger, cards: [] }, tick({ now: NOW + 2 * GAP_MS }), quiet);
    expect(again.card).toBeUndefined();
    const opened = run(first.ledger, tick({ now: NOW + 30 * MIN, hubFocusAt: NOW + 20 * MIN }), quiet);
    expect(opened.ledger.arms.comeback?.opens).toBe(1);
    expect(opened.ledger.pending).toBeUndefined();
  });

  it("asks for the history only when a decision needs it", () => {
    const nothing = step(ledger(), tick());
    expect(nothing.needHistory).toBeUndefined();
    const medalDue = step(ledger({ medalCheckAt: 0 }), tick());
    expect(medalDue.needHistory).toBe(true);
  });
});
