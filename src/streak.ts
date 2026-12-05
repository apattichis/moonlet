/**
 * What a streak gives you: a moon that fills a little every day and is full on the seventh (with a freeze), a short
 * moment with the day's first finished task, and a new trail for your orb's moonlets at 3 to 365 days. All of it
 * is worked out from the history; only which day's moment has played, and what it told you, is remembered.
 */
import { FREEZE_EVERY, MAX_FREEZES } from "./hub/model";

export type TrailId = "moonlight" | "comet" | "moondust" | "twin" | "aurora" | "nebula" | "eclipse" | "year";

export interface Trail {
  id: TrailId;
  name: string;
  /** The streak that earns it. */
  days: number;
  about: string;
}

export const TRAILS: readonly Trail[] = [
  { id: "moonlight", name: "Moonlight", days: 0, about: "The one you start with" },
  { id: "comet", name: "Comet", days: 3, about: "A glowing head and an icy blue tail" },
  { id: "moondust", name: "Moondust", days: 7, about: "Grains that fall behind" },
  { id: "twin", name: "Twin", days: 14, about: "Two fine lines, side by side" },
  { id: "aurora", name: "Aurora", days: 30, about: "Sea green that turns violet" },
  { id: "nebula", name: "Nebula", days: 50, about: "A soft cloud with stars in it" },
  { id: "eclipse", name: "Eclipse", days: 100, about: "A ring of light and a silver tail" },
  { id: "year", name: "Full year", days: 365, about: "Every color of moonlight" },
];

/** The streak as it stands (hub/model.ts StreakInfo has it). */
export interface StreakNow {
  current: number;
  longest: number;
  freezes: number;
  today: boolean;
}

/** How full the moon is, in sevenths. */
export const phase = (day: number) => (day > 0 ? ((day - 1) % FREEZE_EVERY) + 1 : 0);

/** The trails you've earned: yours for good, whatever happens to the streak. */
export const trailsFor = (longest: number) => TRAILS.filter((t) => t.days <= longest);
export const nextReward = (longest: number) => TRAILS.find((t) => t.days > longest);

/** How far the streak is from the next trail, or undefined with all of them earned. */
export function toNextTrail(s: { current: number; longest: number }) {
  const next = nextReward(s.longest);
  return next && { trail: next, left: next.days - s.current, of: next.days, share: s.current / next.days };
}
export const daysLeft = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** The trail your orb wears: the one you picked, or the newest. */
export function wearing(pick: string, longest: number): Trail {
  const mine = trailsFor(longest);
  return mine.find((t) => t.id === pick) ?? mine[mine.length - 1];
}

export interface Moment {
  day: number;
  phase: number;
  /** The moon is full: a freeze. */
  full: boolean;
  /** A trail earned since the last moment. */
  trail?: Trail;
  line: string;
}

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** What today's moment says. `told`: the days of the newest trail it has told you about. */
export function momentFor(s: StreakNow, told: number): Moment {
  const p = phase(s.current);
  const full = p === FREEZE_EVERY;
  const trail = trailsFor(s.longest).filter((t) => t.days > told).at(-1);
  const toFull = FREEZE_EVERY - p;
  // A trail still ahead of you: one this streak gets to, that no earlier streak did.
  const ahead = nextReward(Math.max(s.longest, s.current));
  const toTrail = ahead ? ahead.days - s.current : Infinity;
  const line = trail
    ? full
      ? `Full moon: a freeze and ${trail.name}`
      : `New trail unlocked: ${trail.name}`
    : full
      ? s.freezes >= MAX_FREEZES
        ? `Full moon. You hold ${s.freezes} freezes.`
        : "Full moon. You earned a freeze."
      : s.current <= 1
        ? "A new streak"
        : toTrail < toFull
          ? `${days(toTrail)} to a new trail`
          : `${days(toFull)} to a full moon`;
  return { day: s.current, phase: p, full, trail, line };
}

/** What's remembered, on this computer: both windows read it. */
export interface Ledger {
  /** The day its moment played. */
  day: string;
  /** The newest trail it has told you about, by its days. */
  trail: number;
  /** The streak as last read, so the orb can wear its trail at once. */
  longest: number;
  current: number;
}

export const LEDGER_KEY = "moonlet.streak";
export const blankLedger = (): Ledger => ({ day: "", trail: 0, longest: 0, current: 0 });

export function readLedger(raw: string | null): Ledger {
  try {
    const v = JSON.parse(raw ?? "null") as Ledger | null;
    const ok = v && typeof v.day === "string" && [v.trail, v.longest, v.current].every((n) => Number.isFinite(n));
    return ok ? { day: v.day, trail: v.trail, longest: v.longest, current: v.current } : blankLedger();
  } catch {
    return blankLedger();
  }
}

/** Today's moment hasn't played, and there's something to show for today. */
export const due = (l: Ledger, today: string, doneToday: number, on: boolean) => on && doneToday > 0 && l.day !== today;

const f = (n: number) => n.toFixed(2);

/** The lit part of a moon of radius `r` around 0,0, from new (0) to full (1), filling from the right. */
export function moonPath(lit: number, r: number): string {
  if (lit <= 0.001) return "";
  const k = Math.min(1, lit);
  // The edge between light and dark is half an ellipse: bulging right before half, left after it.
  const w = Math.abs(1 - 2 * k) * r;
  return `M0 ${f(-r)}A${f(r)} ${f(r)} 0 0 1 0 ${f(r)}A${f(w)} ${f(r)} 0 0 ${k < 0.5 ? 0 : 1} 0 ${f(-r)}Z`;
}
