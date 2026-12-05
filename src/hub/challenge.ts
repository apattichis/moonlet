/**
 * The weekly challenge: one small goal each week, sized from your own last four weeks so it's always within reach,
 * worth a bonus star on your journey once you make it. It's worked out from the history alone, so any week's
 * challenge, and whether you made it, reads the same every time: nothing is stored.
 */
import type { Day, Days } from "./model";

export type ChallengeKind = "tasks" | "days" | "hours" | "parallel";

export interface Challenge {
  kind: ChallengeKind;
  title: string;
  goal: number;
  /** How far you are: tasks, days, hours or agents at once. */
  done: number;
  met: boolean;
}

const DAY_MS = 86_400_000;
/** The challenges go round in this order, a different one each week. */
const ROTATION: ChallengeKind[] = ["tasks", "days", "parallel", "hours"];
/** A Monday to count weeks from, so each week always has the same kind. */
const EPOCH = new Date(2024, 0, 1, 12);
/** Bonus stars count from the week challenges began. */
export const FIRST_WEEK = new Date(2026, 10, 30, 12);

/** Monday of the week `d` falls in, at noon (noon keeps daylight saving from shifting a day). */
export function mondayOf(d: Date): Date {
  const m = new Date(d);
  m.setHours(12, 0, 0, 0);
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}

const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/** The week from `monday`, up to `today`: the days so far. */
function weekOf(days: Days, monday: Date, today: Date): Day[] {
  const noon = new Date(today);
  noon.setHours(12, 0, 0, 0);
  const out: Day[] = [];
  for (let i = 0; i < 7; i++) {
    const n = Math.round((noon.getTime() - addDays(monday, i).getTime()) / DAY_MS);
    if (n >= 0) out.push(days.ago(n));
  }
  return out;
}

/** What a week adds up to, for each kind of challenge. */
function measure(week: Day[]): Record<ChallengeKind, number> {
  return {
    tasks: week.reduce((a, d) => a + d.tasks, 0),
    days: week.filter((d) => d.active).length,
    hours: week.reduce((a, d) => a + d.hours, 0),
    parallel: Math.max(0, ...week.map((d) => d.maxParallel)),
  };
}

const kindOf = (monday: Date) => ROTATION[((Math.round((monday.getTime() - EPOCH.getTime()) / (7 * DAY_MS)) % ROTATION.length) + ROTATION.length) % ROTATION.length];

/** The goal for a kind, a little past your usual week (the four before it), so it's a stretch you can make. */
function goalFor(kind: ChallengeKind, before: Record<ChallengeKind, number>[]): number {
  const avg = (k: ChallengeKind) => before.reduce((a, w) => a + w[k], 0) / Math.max(1, before.length);
  if (kind === "tasks") return Math.max(5, Math.ceil(avg("tasks") * 1.1));
  if (kind === "days") return Math.min(7, Math.max(3, Math.round(avg("days")) + 1));
  if (kind === "hours") return Math.max(2, Math.ceil(avg("hours") * 1.1));
  const best = Math.max(0, ...before.map((w) => w.parallel));
  return Math.min(4, Math.max(2, best < 3 ? best + 1 : best));
}

const TITLES: Record<ChallengeKind, (n: number) => string> = {
  tasks: (n) => `Finish ${n} tasks this week`,
  days: (n) => `Work with your agents on ${n} days this week`,
  hours: (n) => `Put in ${n} agent hours this week`,
  parallel: (n) => `Run ${n} agents at once this week`,
};

/** The challenge of the week `monday` starts, as it stands on `today`. */
export function challengeFor(days: Days, monday: Date, today = new Date()): Challenge {
  const kind = kindOf(monday);
  const before = [1, 2, 3, 4].map((w) => measure(weekOf(days, addDays(monday, -7 * w), addDays(monday, -7 * w + 6))));
  const goal = goalFor(kind, before);
  const done = measure(weekOf(days, monday, today))[kind];
  return { kind, title: TITLES[kind](goal), goal, done, met: done >= goal };
}

/** This week's challenge. */
export const thisWeek = (days: Days, today = new Date()) => challengeFor(days, mondayOf(today), today);

/** Bonus stars: every week, since challenges began, whose challenge you made (this one included, once made). */
export function bonusStars(days: Days, today = new Date()): number {
  let stars = 0;
  for (let monday = mondayOf(FIRST_WEEK); monday <= today; monday = addDays(monday, 7)) {
    if (challengeFor(days, monday, today).met) stars++;
  }
  return stars;
}

/** How far along, from 0 to 1. */
export const share = (c: Challenge) => Math.min(1, c.done / c.goal);

/** What's left, in plain words: "3 more tasks", "1 more day", "40 more minutes", "1 more agent at once". */
export function toGo(c: Challenge): string {
  const left = Math.max(0, c.goal - c.done);
  if (c.kind === "hours") {
    const mins = Math.ceil(left * 60);
    return mins >= 60 ? `${Math.ceil(left)} more ${Math.ceil(left) === 1 ? "hour" : "hours"}` : `${mins} more minutes`;
  }
  const word = { tasks: "task", days: "day", parallel: "agent at once" }[c.kind];
  return `${left} more ${left === 1 ? word : c.kind === "parallel" ? "agents at once" : `${word}s`}`;
}
