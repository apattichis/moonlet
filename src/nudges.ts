/**
 * Moonlet's own cards, as opposed to your agents' alerts (which are never held back or mixed with these).
 * They appear by the orb, which is on screen even while the hub is closed, and only at moments that make
 * sense:
 *
 *   - Never while the hub is in front: it already shows all of this, inline.
 *   - Never while you're away from the computer: a card nobody sees is wasted. Moonlet notes what happens.
 *   - When you come back: what your agents finished meanwhile; after a night away, the morning brief
 *     (yesterday in a line, or last week's recap on Monday).
 *   - When a long stretch of agent work winds down: a wrap-up, or your biggest day yet.
 *   - A medal earned while the hub was closed.
 *   - One nudge a day, chosen as below, only while no agent is working.
 *
 * At most three a day, an hour apart; never in quiet hours, full screen or while paused. One switch in
 * Settings turns them off.
 *
 * Which nudge goes out is learned on this computer from which ones you open, after Duolingo's published
 * bandit (Yancey and Settles, "A Sleeping, Recovering Bandit Algorithm for Optimizing Recurring
 * Notifications", KDD 2020): only templates whose condition holds compete ("sleeping"); each scores its
 * open rate against the others', less a penalty for having been sent recently that fades with a 15-day
 * half-life ("recovering"); one is drawn by softmax. The reward is opening Moonlet within two hours.
 * Duolingo's open rates come from millions of sends; one person gets about one nudge a day, so here each
 * template's open rate is drawn from what's known about it (Thompson sampling) before it's scored. While
 * the evidence is thin that keeps every template in play, and as it builds up it settles on the paper's
 * rule. Nothing leaves this computer. See docs/plans/2026-11-27-engagement-design.md.
 */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, type Dispatch } from "react";
import { duration, money } from "./format";
import { isTauri } from "./live";
import { inQuietHours, isPaused, readPrefs, type Prefs } from "./prefs";
import type { Action } from "./store";
import { AGENT_NAMES, HAS_LIMITS, type AgentId, type Mood, type Notice, type Session, type Usage } from "./types";
import { closest, earnedKeys, medals, TIER_NAMES, type Medal } from "./hub/medals";
import { dateKey, Days, planValue, type Day, type History, type StreakInfo } from "./hub/model";
import { toNextTrail } from "./streak";

export type TemplateId = "streak" | "medal" | "paid" | "reset" | "comeback" | "record" | "freeze";

/** What the bandit knows about one template. */
export interface Arm {
  sends: number;
  opens: number;
  /** When it was last sent (ms). */
  last: number;
}

export const GAMMA = 0.017;
export const HALF_LIFE_DAYS = 15;
export const TAU = 0.0025;
/** A template starts out assumed to be opened one time in five. */
const PRIOR_OPENS = 1;
const PRIOR_SENDS = 5;
export const REWARD_MS = 2 * 3_600_000;
const DAY = 86_400_000;

/** A draw from Gamma(shape, 1) for shape >= 1 (Marsaglia and Tsang). */
function gamma(shape: number, rand: () => number): number {
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    // A standard normal, by Box and Muller.
    const z = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    const v = (1 + c * z) ** 3;
    if (v > 0 && Math.log(1 - rand()) < 0.5 * z * z + d - d * v + d * Math.log(v)) return d * v;
  }
}

/** A template's open rate: what's known about it (a Beta posterior), as its mean or, given `rand`, a draw from it. */
function openRate(arm: Arm | undefined, rand?: () => number) {
  const a = (arm?.opens ?? 0) + PRIOR_OPENS;
  const b = (arm?.sends ?? 0) - (arm?.opens ?? 0) + PRIOR_SENDS - PRIOR_OPENS;
  if (!rand) return a / (a + b);
  const x = gamma(a, rand);
  return x / (x + gamma(b, rand));
}

/**
 * Each eligible template's score: its open rate against the others', less the fading penalty for a recent
 * send. Without `rand` the rates are their means (what's shown and tested); with it, draws.
 */
export function scores(eligible: TemplateId[], arms: Partial<Record<TemplateId, Arm>>, now: number, rand?: () => number): Map<TemplateId, number> {
  const rates = new Map(eligible.map((id) => [id, openRate(arms[id], rand)]));
  const mean = [...rates.values()].reduce((a, r) => a + r, 0) / Math.max(1, eligible.length);
  return new Map(
    eligible.map((id) => {
      const last = arms[id]?.last;
      const penalty = last ? GAMMA * 0.5 ** ((now - last) / DAY / HALF_LIFE_DAYS) : 0;
      return [id, rates.get(id)! - mean - penalty];
    }),
  );
}

/** Draw one template by softmax over the scores; better ones win more often, none is starved. */
export function choose(eligible: TemplateId[], arms: Partial<Record<TemplateId, Arm>>, now: number, rand = Math.random): TemplateId | undefined {
  if (!eligible.length) return undefined;
  const s = scores(eligible, arms, now, rand);
  const top = Math.max(...s.values());
  const weights = eligible.map((id) => Math.exp((s.get(id)! - top) / TAU));
  let r = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < eligible.length; i++) {
    r -= weights[i];
    if (r <= 0) return eligible[i];
  }
  return eligible[eligible.length - 1];
}

export interface Nudge {
  /** A bandit template, or one of the moments: coming back, the morning brief, the recap, a wrap-up. */
  id: TemplateId | "recap" | "morning" | "away" | "wrap";
  /** How the mascot looks on the card. */
  mood: Mood;
  title: string;
  text: string;
  page: string;
}

/** A nudge the bandit can choose. */
export type Candidate = Nudge & { id: TemplateId };

export interface Context {
  days: Days;
  prefs: Prefs;
  streak: StreakInfo;
  list: Medal[];
  usage: Partial<Record<AgentId, Usage>>;
  /** When each agent's 5-hour window was last seen running low and resets (ms). */
  lows: Partial<Record<AgentId, number>>;
  now: number;
}

const weekdayName = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long" });

/** What gets a medal to its next tier, where there's something you can do about it today. */
const HOW: Partial<Record<Medal["id"], string>> = {
  conductor: "Start one more session alongside.",
  fullorbit: "Give another agent a task today.",
  worlds: "Point an agent at another project.",
  autopilot: "Hand over a bigger, well-specified task.",
  bigday: "Keep your agents busy a bit longer.",
};

/** The project with the most agent time on a day, if any. */
const topProject = (d: Day | undefined) => d?.s?.projects.slice().sort((x, y) => y.ms - x.ms)[0]?.name;

/** The templates whose condition holds right now, each with copy that's true at this moment. */
export function candidates({ days, prefs, streak, list, usage, lows, now }: Context): Candidate[] {
  const out: Candidate[] = [];
  const today = days.ago(0);

  const near = closest(list);
  if (near?.next && near.progress >= 0.85) {
    const how = HOW[near.id];
    out.push({ id: "medal", mood: "curious", title: `${near.name}, ${TIER_NAMES[near.level].toLowerCase()}, is close`, text: `${near.toNext}.${how ? ` ${how}` : ""}`, page: "progress" });
  }
  const value = planValue(days, prefs);
  if (value.paidOn && now - value.paidOn.getTime() < 2 * DAY) {
    out.push({ id: "paid", mood: "cheer", title: "Your plan paid for itself", text: `${money(value.value)} of work against a ${money(value.price)} plan.`, page: "progress" });
  }
  for (const a of HAS_LIMITS) {
    const resetAt = lows[a];
    const five = usage[a]?.fiveHour;
    if (resetAt && now > resetAt && now - resetAt < 6 * 3_600_000 && (!five || five.leftPct > 90)) {
      out.push({ id: "reset", mood: "sunrise", title: `${AGENT_NAMES[a]} has a full window`, text: "Its 5-hour limit just reset.", page: "overview" });
      break;
    }
  }
  const last = [...days.all].reverse().find((d) => d.active);
  const quiet = last ? Math.floor((now - last.date.getTime()) / DAY) : 0;
  if (last && quiet >= 3 && quiet <= 30) {
    const project = last.s?.projects.slice().sort((x, y) => y.ms - x.ms)[0]?.name;
    out.push({ id: "comeback", mood: "hello", title: "Pick up where you left off", text: project ? `Last time: ${project}, ${quiet} days ago.` : `Your agents have been quiet ${quiet} days.`, page: "overview" });
  }
  const best = Math.max(0, ...days.all.filter((d) => d.key !== today.key).map((d) => d.hours));
  if (best >= 2 && today.hours >= best * 0.8 && today.hours < best) {
    out.push({ id: "record", mood: "curious", title: "Close to your biggest day", text: `${duration((best - today.hours) * 3_600_000)} more makes today your biggest.`, page: "progress" });
  }
  if (streak.today && streak.current > 0 && streak.current % 7 === 0) {
    out.push({ id: "freeze", mood: "proud", title: "You earned a streak freeze", text: `It covers a day off. You have ${streak.freezes}.`, page: "progress" });
  }
  return out;
}

/** A medal's next star when it's nearly there (85% of the way or more), in words for the panel. */
export function almostThere(list: Medal[]): string | undefined {
  const near = closest(list);
  if (!near?.next || near.progress < 0.85) return undefined;
  return `Almost ${TIER_NAMES[near.level].toLowerCase()} on ${near.name}: ${near.toNext}`;
}

/** The panel's hint, as the last look at your medals left it. */
export const readAlmost = () => load().almost;

/** Streak reminders: the first from this hour, the last chance from the next. */
export const STREAK_FROM = 17;
export const LAST_CHANCE_AT = 21;

/** Time until midnight, in words: "4 hours", "an hour", "25 minutes". */
export function untilMidnight(now: number): string {
  const end = new Date(now);
  end.setHours(24, 0, 0, 0);
  const mins = Math.max(1, Math.floor((end.getTime() - now) / 60_000));
  const hours = Math.floor(mins / 60);
  return hours >= 2 ? `${hours} hours` : hours === 1 ? "an hour" : `${mins} ${mins === 1 ? "minute" : "minutes"}`;
}

/**
 * Today hasn't counted yet and the streak is worth keeping: how long is left, and what's at stake (the days, and a
 * trail tonight's prompt would unlock). `last`: the final call of the evening.
 */
export function streakWarning(s: StreakInfo, now: number, last: boolean): Nudge {
  const left = untilMidnight(now);
  const next = toNextTrail(s);
  const unlocks = next && next.left === 1 ? ` and unlocks ${next.trail.name}` : "";
  if (!last) return { id: "streak", mood: "worried", title: `Your ${s.current}-day streak`, text: `${left[0].toUpperCase()}${left.slice(1)} left today. One prompt keeps it going${unlocks}.`, page: "progress" };
  const keep = s.freezes ? `A freeze would cover today, but one prompt keeps it whole${unlocks}.` : `One prompt saves all ${s.current} days${unlocks}.`;
  return { id: "streak", mood: "worried", title: `Last chance for your ${s.current}-day streak`, text: `It ends at midnight, ${left} from now. ${keep}`, page: "progress" };
}

/** The hour you usually start, from the first working hour of each recent day; 10am until there's enough. */
export function usualStart(days: Days): number {
  const firsts = days
    .last(28)
    .map((d) => {
      const hours = Array.from({ length: 24 }, (_, h) => Object.values(d.s?.hourMs ?? {}).reduce((a, hs) => a + (hs?.[h] ?? 0), 0));
      return hours.findIndex((ms) => ms > 0);
    })
    .filter((h) => h >= 0)
    .sort((a, b) => a - b);
  return firsts.length >= 3 ? firsts[Math.floor(firsts.length / 2)] : 10;
}

/** Last week, Monday to Sunday, for the recap. Undefined when nothing happened. */
export function recap(days: Days, now: number): Nudge | undefined {
  const sinceMonday = (new Date(now).getDay() + 6) % 7;
  const week = days.last(sinceMonday + 8).slice(0, 7);
  const hours = week.reduce((a, d) => a + d.hours, 0);
  if (hours <= 0) return undefined;
  const tasks = week.reduce((a, d) => a + d.tasks, 0);
  const top = week.reduce((a, d) => (d.hours > a.hours ? d : a));
  return {
    id: "recap",
    mood: "sunrise",
    title: "Your week",
    text: `${duration(hours * 3_600_000)} of work, ${tasks} ${tasks === 1 ? "task" : "tasks"}. Best day: ${weekdayName(top.date)}.`,
    page: "history",
  };
}

/** The first time you sit down in the morning: yesterday in a line, or last week's recap on a Monday. */
export function morning(days: Days, now: number): Nudge | undefined {
  if (new Date(now).getDay() === 1) {
    const r = recap(days, now);
    if (r) return r;
  }
  const y = days.ago(1);
  if (!y.active) return undefined;
  const where = topProject(y);
  return { id: "morning", mood: "sunrise", title: "Good morning", text: `Yesterday: ${duration(y.hours * 3_600_000)} of agent work, ${y.tasks} ${y.tasks === 1 ? "task" : "tasks"}${where ? `, mostly ${where}` : ""}.`, page: "overview" };
}

/** A session's own summary when it's short and says something, ending in a full stop. */
function said(s: Session) {
  const t = s.summary?.trim() ?? "";
  if (!t || t.length > 56 || /^(finished|done|waiting|working)\b/i.test(t)) return "";
  return ` ${t.replace(/[.!]*$/, ".")}`;
}

/**
 * What happened while you were away, from the sessions that finished meanwhile: who finished what and where,
 * and whether one is waiting on you now. Undefined when nothing happened.
 */
export function whileAway(sessions: Session[], since: number, tasks: number, agentMs: number): Nudge | undefined {
  const finished = sessions.filter((s) => s.status === "done" && s.since >= since);
  const waiting = sessions.find((s) => s.status === "needs-you");
  const ask = waiting ? ` ${AGENT_NAMES[waiting.agent]} is waiting on you.` : "";
  const card = (text: string): Nudge => ({ id: "away", mood: "hello", title: "While you were away", text, page: "overview" });
  if (finished.length === 1 && tasks <= 1) {
    const s = finished[0];
    return card(`${AGENT_NAMES[s.agent]} finished in ${s.project}.${said(s) || ask}`);
  }
  const n = Math.max(tasks, finished.length);
  if (n >= 1) {
    const places = [...new Set(finished.map((s) => s.project))];
    const where = !places.length ? "" : places.length === 1 ? ` in ${places[0]}` : places.length === 2 ? `: ${places[0]} and ${places[1]}` : `: ${places[0]}, ${places[1]} and ${places.length - 2} more`;
    return card(`${n} ${n === 1 ? "task" : "tasks"} finished${where}.${ask}`);
  }
  if (agentMs >= 10 * 60_000) return card(`Your agents worked ${duration(agentMs)}.${ask}`);
  return undefined;
}

/* ------------------------------------------------------------------ what's remembered, on this computer */

export interface Ledger {
  arms: Partial<Record<TemplateId, Arm>>;
  /** The day the last daily nudge went out. */
  day: string;
  /** A nudge waiting for its reward. */
  pending?: { id: TemplateId; at: number };
  /** The day of the last morning brief. */
  briefed: string;
  /** Medal tiers already announced here. */
  medals: string[] | null;
  lows: Partial<Record<AgentId, number>>;
  /** When you stepped away, and the day's counts then, so coming back can say what happened. */
  away?: { since: number; done: number; agentMs: number };
  /** A stretch of agent work: when it started, the day's counts then, and when an agent last worked. */
  burst?: { start: number; done: number; agentMs: number; lastWorking: number };
  /** When today's Moonlet cards went out. */
  cards: number[];
  /** When new medals were last looked for. */
  medalCheckAt?: number;
  /** The streak reminders already given today: the first, and whether the last chance has gone too. */
  warned?: { day: string; last: boolean };
  /** A medal star within reach, in words, for the panel ("Almost silver on Many worlds: 8 of 10 projects"). */
  almost?: string;
}

const KEY = "moonlet.nudges";
/** Written by the hub each time it comes to the front (a nudge's reward, opening it opens the hub). */
export const HUB_FOCUS = "moonlet.hub.focusAt";
/** Written by the hub every minute while it's in front: Moonlet's cards wait while it is. */
export const HUB_HERE = "moonlet.hub.here";
const SEEN = "moonlet.medals.seen";

/** A stored list of keys, or none if it's missing or damaged. */
function readList(raw: string | null): string[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const blank = (): Ledger => ({ arms: {}, day: "", briefed: "", medals: null, lows: {}, cards: [] });
function load(): Ledger {
  try {
    return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return blank();
  }
}
const save = (l: Ledger) => localStorage.setItem(KEY, JSON.stringify(l));

const nudgeNotice = (n: Nudge, now: number): Notice => ({ id: `nudge:${n.id}:${now}`, sessionId: `nudge:${n.id}:${now}`, agent: "claude", kind: "nudge", project: n.title, text: n.text, at: now, page: n.page, mood: n.mood });

const TICK_MS = 60_000;
const FIRST_TICK_MS = 45_000;
/** No input this long and you're away; input this recent and you're here. */
export const AWAY_MS = 5 * 60_000;
export const HERE_MS = 90_000;
/** Away at least this long before coming back says what happened. */
export const WORTH_TELLING_MS = 15 * 60_000;
/** A night away: the next return in the morning gets the brief. */
export const NIGHT_MS = 5 * 3_600_000;
/** A stretch of agent work ends once nothing has worked for this long; it earns a wrap-up past WRAP_MIN_MS. */
export const BURST_END_MS = 20 * 60_000;
export const WRAP_MIN_MS = 45 * 60_000;
/** Moonlet's own cards: at most this many a day, this far apart. */
export const MAX_A_DAY = 3;
export const GAP_MS = 60 * 60_000;
/** The hub was in front this recently: it's already showing all of this. */
export const HUB_SHOWING_MS = 3 * 60_000;
/** New medals are looked for this often; the history is read only then (or for the day's nudge). */
export const MEDAL_CHECK_MS = 10 * 60_000;

/** Everything a tick knows about the moment, gathered by the orb window. */
export interface Tick {
  now: number;
  prefs: Prefs;
  /** Since the last keyboard or mouse input (ms), or null where the system can't say. */
  idleMs: number | null;
  /** A full-screen app, game or presentation is in front. */
  fullscreen: boolean;
  /** When the hub last came to the front, and when it last said it's still there. */
  hubFocusAt: number;
  hubHereAt: number;
  sessions: Session[];
  /** Cards on the orb right now. */
  showing: number;
  usage: Partial<Record<AgentId, Usage>>;
  /** Tasks finished and agent time today, as the orb counts them. */
  doneToday: number;
  agentMsToday: number;
  /** Medal tiers the hub has already shown you, or null if it never has. */
  seenMedals: string[] | null;
  rand?: () => number;
}

export interface Step {
  ledger: Ledger;
  /** The card to show, if this is the moment for one. */
  card?: Nudge;
  /** The decision needs the history: call again with it (same ledger, same tick). */
  needHistory?: true;
}

/**
 * One tick of Moonlet's own cards, as a pure function: the moment in, the new memory and at most one card
 * out. It notes when you step away and when agents start and stop, and speaks only when it makes sense:
 * never while the hub is in front or you're away; on your return, after a long stretch of work, for a medal
 * earned while the hub was closed, and once a day for the bandit's pick. Reads the history only when a
 * decision needs it, by asking for it.
 */
export function step(prev: Ledger, k: Tick, days?: Days): Step {
  // A deep copy (plain data); JSON rather than structuredClone, which older macOS WebKit lacks.
  const l: Ledger = JSON.parse(JSON.stringify(prev));
  const t = k.now;
  const today = dateKey(new Date(t));
  const hour = new Date(t).getHours();

  // A nudge that was opened within two hours counts for its template; after that it didn't land.
  if (l.pending) {
    const arm = l.arms[l.pending.id];
    if (k.hubFocusAt > l.pending.at && k.hubFocusAt - l.pending.at <= REWARD_MS) {
      if (arm) arm.opens++;
      l.pending = undefined;
    } else if (t - l.pending.at > REWARD_MS) {
      l.pending = undefined;
    }
  }
  l.cards = l.cards.filter((c) => dateKey(new Date(c)) === today);
  for (const a of HAS_LIMITS) {
    const five = k.usage[a]?.fiveHour;
    if (five && five.leftPct < 25) l.lows[a] = five.resetsAt;
  }

  // Where you are, and what your agents are doing; a stretch of work belongs to one day.
  const here = k.idleMs === null || k.idleMs < HERE_MS;
  if (k.idleMs !== null && k.idleMs >= AWAY_MS && !l.away) l.away = { since: t - k.idleMs, done: k.doneToday, agentMs: k.agentMsToday };
  if (l.away && dateKey(new Date(l.away.since)) !== today) l.away = { ...l.away, done: 0, agentMs: 0 };
  if (l.burst && dateKey(new Date(l.burst.start)) !== today) l.burst = undefined;
  const working = k.sessions.some((s) => s.status === "working");
  if (working) {
    l.burst ??= { start: t, done: k.doneToday, agentMs: k.agentMsToday, lastWorking: t };
    l.burst.lastWorking = t;
  }

  // When a card may speak at all.
  if (!k.prefs.nudges) {
    l.away = undefined;
    l.burst = undefined;
    return { ledger: l };
  }
  if (!here || isPaused(k.prefs, t) || inQuietHours(k.prefs, new Date(t)) || k.showing) return { ledger: l };
  if (t - Math.max(k.hubFocusAt, k.hubHereAt) < HUB_SHOWING_MS) {
    // You came back to the hub itself: it tells you everything there.
    l.away = undefined;
    return { ledger: l };
  }
  if (hour < 6 || hour >= 23 || (k.prefs.quietFullscreen && k.fullscreen)) return { ledger: l };
  const full = l.cards.length >= MAX_A_DAY;
  const spaced = !l.cards.length || t - l.cards[l.cards.length - 1] >= GAP_MS;
  const show = (card: Nudge): Step => {
    l.cards.push(t);
    return { ledger: l, card };
  };

  // Coming back: the morning brief after a night away, otherwise what your agents did meanwhile.
  if (l.away) {
    const was = l.away;
    const awayFor = t - was.since;
    if (!full && awayFor >= NIGHT_MS && hour >= 5 && hour < 12 && l.briefed !== today) {
      if (!days) return { ledger: prev, needHistory: true };
      l.away = undefined;
      l.briefed = today;
      const brief = morning(days, t);
      if (brief) return show(brief);
    }
    l.away = undefined;
    if (!full && awayFor >= WORTH_TELLING_MS) {
      const news = whileAway(k.sessions, was.since, Math.max(0, k.doneToday - was.done), Math.max(0, k.agentMsToday - was.agentMs));
      if (news) return show(news);
    }
  }

  // A long stretch of agent work just wound down: a wrap-up, or your biggest day.
  const b = l.burst;
  if (b && !working && t - b.lastWorking >= BURST_END_MS) {
    const ms = k.agentMsToday - b.agentMs;
    if (!full && spaced && ms >= WRAP_MIN_MS) {
      if (!days) return { ledger: prev, needHistory: true };
      l.burst = undefined;
      const best = Math.max(0, ...days.all.filter((x) => x.key !== today).map((x) => x.hours));
      const biggest = days.ago(0).hours > best && best > 0;
      const tasks = Math.max(0, k.doneToday - b.done);
      const where = topProject(days.ago(0));
      return show({ id: "wrap", mood: biggest ? "cheer" : "neutral", title: biggest ? "Your biggest day yet" : "That was a good stretch", text: `${duration(ms)} of agent work, ${tasks} ${tasks === 1 ? "task" : "tasks"}${where ? `, mostly in ${where}` : ""}.`, page: biggest ? "progress" : "overview" });
    }
    l.burst = undefined;
  }

  // Nothing else interrupts work in progress, and the history is read only when there's something to decide.
  if (working || k.sessions.some((s) => s.status === "needs-you")) return { ledger: l };
  const nudgeDue = !full && spaced && l.day !== today;
  const medalDue = !full && t - (l.medalCheckAt ?? 0) >= MEDAL_CHECK_MS;
  // A streak at risk has its own reminders, apart from the day's one nudge: one in the evening, one last chance.
  const warned = l.warned?.day === today ? l.warned : null;
  const streakDue = !full && spaced && hour >= STREAK_FROM && (!warned || (!warned.last && hour >= LAST_CHANCE_AT));
  if (!nudgeDue && !medalDue && !streakDue) return { ledger: l };
  if (!days) return { ledger: prev, needHistory: true };
  l.medalCheckAt = t;
  const streak = days.streakInfo();
  const list = medals(days, k.prefs, streak);
  l.almost = almostThere(list);

  // A medal earned while the hub was closed: right away, whatever the spacing, within the day's cards.
  const keys = earnedKeys(list);
  if (!full && keys.length) {
    const told = new Set([...(l.medals ?? []), ...(k.seenMedals ?? [])]);
    const news = keys.filter((key) => !told.has(key));
    if (news.length) {
      const first = k.seenMedals === null && l.medals === null;
      // The best of what's new: the highest tier, a hidden medal above all.
      const m = list.filter((x) => news.some((key) => key.startsWith(`${x.id}:`))).sort((x, y) => (y.hidden ? 4 : y.level) - (x.hidden ? 4 : x.level))[0];
      l.medals = keys;
      return show(
        first
          ? { id: "medal", mood: "cheer", title: "Your medals are here", text: `${list.filter((x) => x.level).length} medals, made from your own numbers.`, page: "progress" }
          : { id: "medal", mood: "cheer", title: "New medal", text: `${m.name}, ${m.hidden ? "a hidden one" : `${TIER_NAMES[m.level - 1].toLowerCase()}: ${m.tiers[m.level - 1].label}`}.`, page: "progress" },
      );
    }
  }

  // The streak, before today counts. Coming back late in the evening goes straight to the last chance.
  if (streakDue && !streak.today && streak.current >= 2) {
    const last = hour >= LAST_CHANCE_AT;
    l.warned = { day: today, last };
    return show(streakWarning(streak, t, last));
  }

  // The day's one nudge, chosen by the bandit, from an hour after you usually start.
  if (!nudgeDue) return { ledger: l };
  const options = hour >= usualStart(days) + 1 ? candidates({ days, prefs: k.prefs, streak, list, usage: k.usage, lows: l.lows, now: t }) : [];
  const pick = choose(
    options.map((n) => n.id),
    l.arms,
    t,
    k.rand,
  );
  if (!pick) return { ledger: l };
  const arm = (l.arms[pick] ??= { sends: 0, opens: 0, last: 0 });
  arm.sends++;
  arm.last = t;
  l.day = today;
  l.pending = { id: pick, at: t };
  return show(options.find((x) => x.id === pick)!);
}

interface Live {
  sessions: Session[];
  notices: Notice[];
  usage: Partial<Record<AgentId, Usage>>;
  doneToday: number;
  agentMsToday: number;
}

/** Runs Moonlet's own cards from the orb window: gathers the moment once a minute and lets `step` decide. */
export function useNudges(dispatch: Dispatch<Action>, live: Live) {
  const latest = useRef(live);
  latest.current = live;
  useEffect(() => {
    if (!isTauri) return;
    const tick = async () => {
      const { sessions, notices, usage, doneToday, agentMsToday } = latest.current;
      const prefs = readPrefs();
      const [idleMs, fullscreen] = await Promise.all([invoke<number | null>("idle_ms").catch(() => null), prefs.quietFullscreen ? invoke<boolean>("busy").catch(() => false) : false]);
      const seen = localStorage.getItem(SEEN);
      const k: Tick = {
        now: Date.now(),
        prefs,
        idleMs,
        fullscreen,
        hubFocusAt: Number(localStorage.getItem(HUB_FOCUS)) || 0,
        hubHereAt: Number(localStorage.getItem(HUB_HERE)) || 0,
        sessions,
        showing: notices.length,
        usage,
        doneToday,
        agentMsToday,
        seenMedals: seen === null ? null : readList(seen),
      };
      let r = step(load(), k);
      if (r.needHistory) {
        const days = new Days((await invoke<History>("history").catch(() => null))?.days ?? []);
        r = step(load(), k, days);
      }
      save(r.ledger);
      if (r.card) dispatch({ type: "notify", notice: nudgeNotice(r.card, k.now), quiet: false });
    };
    const first = setTimeout(() => void tick(), FIRST_TICK_MS);
    const every = setInterval(() => void tick(), TICK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [dispatch]);
}
