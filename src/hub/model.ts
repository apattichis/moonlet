/**
 * Everything the hub shows, worked out from what the core keeps: the daily
 * history (stats.rs) and the live moment (live.ts). The browser preview feeds
 * the same shapes from demo data, so every page has one code path.
 */
import { planPrice, type Prefs } from "../prefs";
import { AGENT_ORDER as AGENTS, type AgentId } from "../types";

interface ProjectTime {
  name: string;
  agent: AgentId;
  ms: number;
  tasks?: number;
  chats?: number;
}

/** One agent's tokens in a day by kind, and each kind's value at API prices (stats.rs Mix). */
export interface Mix {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  /** Input, cache read, cache write, output. */
  value: number[];
}

/** One day as the core reports it (stats.rs DaySummary). Maps are keyed by agent. */
export interface DaySummary {
  date: string;
  agentMs: Partial<Record<AgentId, number>>;
  tasks: Partial<Record<AgentId, number>>;
  sessions: Partial<Record<AgentId, number>>;
  output: Partial<Record<AgentId, number>>;
  cost: Partial<Record<AgentId, number>>;
  /** Where each agent's tokens went (cores from 27 November on). */
  mix?: Partial<Record<AgentId, Mix>>;
  provisional: boolean;
  hourMs: Partial<Record<AgentId, number[]>>;
  projects: ProjectTime[];
  maxParallel: number;
  approvals: number;
  approvalMs: number;
  fastestApprovalMs: number;
  longestTurnMs: number;
  longestTurnProject: string;
  /** Corrections you made mid-task: from your brief, or from the agent's work (cores with rework tracking). */
  steersSpec?: number;
  steersAgent?: number;
  /** Tasks that needed at least one correction. */
  steered?: number;
  /** Corrections were counted this day, so its other tasks shipped on the first try. */
  rework?: boolean;
  /** Its tasks counted while corrections were: on the day you updated, not those from before. 0 or missing on a day
   *  only an earlier Moonlet counted, which goes by all its tasks. */
  tracked?: number;
}

export interface History {
  days: DaySummary[];
  /** Models no price source knows yet. */
  unpriced: string[];
}

/** About three words for every four tokens. */
export const WORDS = 0.75;
/** Tokens in an average novel. */
export const NOVEL = 120_000;
const HOUR = 3_600_000;
const total = (r: Partial<Record<AgentId, number>>) => AGENTS.reduce((sum, a) => sum + (r[a] ?? 0), 0);
const perAgent = (pick: (a: AgentId) => number) => Object.fromEntries(AGENTS.map((a) => [a, pick(a)])) as Record<AgentId, number>;
const pad = (n: number) => String(n).padStart(2, "0");
export const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseKey = (k: string) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)), 12);

/** Noon, `n` days before today (noon keeps daylight-saving changes from skipping a day). */
export function daysAgo(n: number) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

export interface Day {
  key: string;
  date: Date;
  hours: number;
  byAgent: Record<AgentId, number>;
  tasks: number;
  output: number;
  cost: number;
  /** Claude Code alone, for the comparison with published Claude Code figures. */
  claudeCost: number;
  maxParallel: number;
  active: boolean;
  s?: DaySummary;
}

function toDay(key: string, s?: DaySummary): Day {
  const byAgent = perAgent((a) => (s?.agentMs[a] ?? 0) / HOUR);
  const hours = total(byAgent);
  const tasks = s ? total(s.tasks) : 0;
  return {
    key,
    date: parseKey(key),
    hours,
    byAgent,
    tasks,
    output: s ? total(s.output) : 0,
    cost: s ? total(s.cost) : 0,
    claudeCost: s?.cost.claude ?? 0,
    maxParallel: s?.maxParallel ?? 0,
    // A minute of work or a finished task makes a day count.
    active: hours >= 1 / 60 || tasks > 0,
    s,
  };
}

/** The history, indexed by date. A day with no record reads as an empty day. */
export class Days {
  private by: Map<string, DaySummary>;
  readonly all: Day[];

  constructor(days: DaySummary[]) {
    this.by = new Map(days.map((d) => [d.date, d]));
    this.all = [...this.by.keys()].sort().map((k) => toDay(k, this.by.get(k)));
  }

  /** `n` days ago (0 = today). */
  ago(n: number): Day {
    const key = dateKey(daysAgo(n));
    return toDay(key, this.by.get(key));
  }

  /** The last `n` days, oldest first, today last. */
  last(n: number): Day[] {
    return Array.from({ length: n }, (_, i) => this.ago(n - 1 - i));
  }

  /** This calendar month so far. */
  month(): Day[] {
    return this.last(new Date().getDate());
  }

  get first(): Day | undefined {
    return this.all.find((d) => d.active);
  }

  /** Days in a row with work, ending today (or yesterday, if today hasn't started yet), freezes included. */
  streak(): number {
    return this.streakInfo().current;
  }

  longestStreak(): number {
    return this.streakInfo().longest;
  }

  /**
   * The streak, worked out from the history on every read, so there's nothing to store or lose. Every 7 days
   * in a row earn a freeze (up to 2); a day with no work spends one instead of ending the streak. Today
   * counts once it has work, and doesn't end anything before then.
   */
  streakInfo(): StreakInfo {
    const info: StreakInfo = { current: 0, longest: 0, freezes: 0, frozen: new Set(), today: this.ago(0).active, reached: {} };
    const first = this.first;
    if (!first) return info;
    const span = Math.round((daysAgo(0).getTime() - first.date.getTime()) / 86_400_000);
    let run = 0;
    for (let n = span; n >= 0; n--) {
      const d = this.ago(n);
      if (d.active) {
        run++;
        if (run % FREEZE_EVERY === 0) info.freezes = Math.min(MAX_FREEZES, info.freezes + 1);
        if (run > info.longest) {
          info.longest = run;
          if (STREAK_MARKS.includes(run)) info.reached[run] = d.date;
        }
      } else if (n === 0) {
        // Today has time yet.
      } else if (run > 0 && info.freezes > 0) {
        info.freezes--;
        info.frozen.add(d.key);
      } else {
        run = 0;
      }
    }
    info.current = run;
    return info;
  }
}

/**
 * Where this month is heading at the pace so far: the total by its last day, and that day ("31 Dec"). Only from the
 * second day (one morning says too little) until the last.
 */
export function monthPace(daily: number[], now = new Date()): { total: number; by: string } | undefined {
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const sofar = daily.length, spent = daily.reduce((a, b) => a + b, 0);
  if (sofar < 2 || sofar >= end.getDate() || spent <= 0) return undefined;
  return { total: spent + (spent / sofar) * (end.getDate() - sofar), by: end.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) };
}

/** One freeze for every 7 days in a row, holding up to 2. */
export const FREEZE_EVERY = 7;
export const MAX_FREEZES = 2;
/** Streak lengths whose first day is remembered (the Unbroken medal's tiers). */
export const STREAK_MARKS = [7, 30, 100];

export interface StreakInfo {
  current: number;
  longest: number;
  /** Freezes held now. */
  freezes: number;
  /** Days without work that a freeze covered. */
  frozen: Set<string>;
  /** Today already has work. */
  today: boolean;
  /** The first day the streak reached each of STREAK_MARKS. */
  reached: Partial<Record<number, Date>>;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

/** Your usual day and week, from the weeks before this one. */
export function averages(days: Days) {
  const before = days.last(31).slice(0, 30).filter((d) => d.active);
  const weeks = [1, 2, 3, 4].map((w) => days.last(7 * (w + 1)).slice(0, 7).reduce((a, d) => a + d.hours, 0)).filter((h) => h > 0);
  return { day: mean(before.map((d) => d.hours)), week: mean(weeks) };
}

/**
 * What a month of your agent work would have cost at API prices, against what
 * your plans cost. Only agents with a subscription count; pay-as-you-go is
 * already the API price.
 */
export function planValue(days: Days, prefs: Prefs) {
  const paid = AGENTS.filter((a) => (planPrice(prefs, a) ?? 0) > 0);
  const price = paid.reduce((p, a) => p + (planPrice(prefs, a) ?? 0), 0);
  const daily = days.month().map((d) => paid.reduce((c, a) => c + (d.s?.cost[a] ?? 0), 0));
  const value = daily.reduce((a, b) => a + b, 0);
  let run = 0;
  const crossed = daily.findIndex((c) => (run += c) >= price);
  return {
    price,
    value,
    daily,
    paidOn: price > 0 && crossed >= 0 ? daysAgo(daily.length - 1 - crossed) : undefined,
    provisional: days.month().some((d) => d.s?.provisional),
  };
}

/**
 * Where your Claude Code use sits among developers. The Claude Code docs report
 * about $13 per active day on average, with 90% under $30. An exponential
 * distribution with a $13 mean puts its 90th percentile at $29.9, matching both,
 * so it's the curve drawn and the one your share is read from.
 */
/**
 * The published figures, and the sentence that states them: the link scrolls there and highlights it ("the average cost
 * is around $13 per developer per active day ... below $30 per active day for 90% of users").
 */
export const COMPARE = { mean: 13, p90: 30, source: "https://code.claude.com/docs/en/costs#:~:text=the%20average%20cost%20is%20around%20%2413,for%2090%25%20of%20users" };

export function comparison(days: Days) {
  const active = days.last(30).filter((d) => (d.s?.agentMs.claude ?? 0) > 0 || d.claudeCost > 0);
  const perDay = mean(active.map((d) => d.claudeCost));
  if (perDay === undefined || active.length < 1) return undefined;
  const above = Math.exp(-perDay / COMPARE.mean);
  return { perDay, topPct: Math.min(99, Math.max(1, Math.round(above * 100))), days: active.length };
}

/** Night is 9pm to 5am. */
export const isNight = (h: number) => h >= 21 || h < 5;

/** Work by hour of the day across `list`, in hours. */
export function byHour(list: Day[]) {
  const hours = Array.from({ length: 24 }, () => 0);
  for (const d of list) for (const a of AGENTS) d.s?.hourMs[a]?.forEach((ms, h) => (hours[h] += ms / HOUR));
  return hours;
}

export function nightShare(hours: number[]) {
  const all = hours.reduce((a, b) => a + b, 0);
  return all > 0 ? hours.reduce((a, h, i) => a + (isNight(i) ? h : 0), 0) / all : undefined;
}

/** Agent hours, tasks and tokens across `list`, in all and per agent. */
export function totals(list: Day[]) {
  const t = { hours: 0, tasks: 0, output: 0, cost: 0, hoursBy: perAgent(() => 0), tasksBy: perAgent(() => 0) };
  for (const d of list) {
    t.hours += d.hours;
    t.tasks += d.tasks;
    t.output += d.output;
    t.cost += d.cost;
    for (const a of AGENTS) {
      t.hoursBy[a] += d.byAgent[a];
      t.tasksBy[a] += d.s?.tasks[a] ?? 0;
    }
  }
  return t;
}

/** A project's work across some days, whichever agents did it. */
export interface ProjectTotal {
  name: string;
  ms: number;
  tasks: number;
  chats: number;
  /** Its busiest day. */
  best: { date: Date; ms: number };
}

/** Each project's work across `list`, most time first. */
export function projectTotals(list: Day[]): ProjectTotal[] {
  const by = new Map<string, ProjectTotal>();
  for (const d of list) {
    const today = new Map<string, number>();
    for (const p of d.s?.projects ?? []) {
      const had = by.get(p.name) ?? { name: p.name, ms: 0, tasks: 0, chats: 0, best: { date: d.date, ms: 0 } };
      by.set(p.name, { ...had, ms: had.ms + p.ms, tasks: had.tasks + (p.tasks ?? 0), chats: had.chats + (p.chats ?? 1) });
      today.set(p.name, (today.get(p.name) ?? 0) + p.ms);
    }
    for (const [name, ms] of today) {
      const p = by.get(name)!;
      if (ms > p.best.ms) p.best = { date: d.date, ms };
    }
  }
  return [...by.values()].sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name));
}

/** A column under the flight: a project, or everything after the first three together. */
export interface Column {
  name: string;
  names: string[];
  ms: number;
  tasks: number;
  chats: number;
  /** Only short chats, which a count of chats says more about than one of tasks. */
  quick: boolean;
  about: string;
}

/** Under ten minutes in all is a quick chat, not a project. */
const QUICK_MS = 10 * 60_000;
const COLUMNS = 4;

export function columns(projects: ProjectTotal[]): Column[] {
  const spent = (ms: number) => (ms >= HOUR ? `${(ms / HOUR).toFixed(ms >= 10 * HOUR ? 0 : 1)}h` : `${Math.max(1, Math.round(ms / 60_000))}m`);
  const one = (p: ProjectTotal): Column => ({ ...p, names: [p.name], quick: false, about: `Busiest on ${p.best.date.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, ${spent(p.best.ms)}` });
  // Quick chats never take a project's place, unless they're all there is.
  const real = projects.filter((p) => p.ms >= QUICK_MS), quick = projects.filter((p) => p.ms < QUICK_MS);
  if (real.length === 0 && quick.length <= COLUMNS) return quick.map(one);
  const fits = real.length + quick.length <= COLUMNS ? real.length : Math.min(real.length, COLUMNS - 1);
  const shown = real.slice(0, fits).map(one), rest = [...real.slice(fits), ...quick];
  if (rest.length === 0) return shown;
  if (shown.length + rest.length <= COLUMNS && rest.length === 1) return [...shown, one(rest[0])];
  const sum = (pick: (p: ProjectTotal) => number) => rest.reduce((a, p) => a + pick(p), 0);
  const small = real.length <= fits;
  const list = rest.slice(0, 3).map((p) => `${p.name} ${spent(p.ms)}`).join(", ");
  return [...shown, { name: small ? "Quick chats" : `${rest.length} more projects`, names: rest.map((p) => p.name), ms: sum((p) => p.ms), tasks: sum((p) => p.tasks), chats: sum((p) => p.chats), quick: small, about: small ? "Under ten minutes each" : `${list}${rest.length > 3 ? " and others" : ""}` }];
}

/** Everything your agents did in one line, in order: which project, on which day, from which of your hours to which. */
export interface Piece {
  day: Day;
  name: string;
  start: number;
  end: number;
}

export function workLine(days: Day[]): { hours: number; pieces: Piece[] } {
  const pieces: Piece[] = [];
  let at = 0;
  for (const day of days) {
    let from = at;
    for (const p of projectTotals([day])) {
      const to = Math.min(at + day.hours, from + p.ms / HOUR);
      if (to > from) pieces.push({ day, name: p.name, start: from, end: to });
      from = to;
    }
    at += day.hours;
  }
  return { hours: at, pieces };
}

/** The day your hours reached `hours`. */
export function dateAtHours(days: Day[], hours: number): Date | undefined {
  let at = 0;
  return days.find((d) => (at += d.hours) >= hours)?.date;
}

/** Hours worked today per hour of the day, for one agent. */
export const hoursToday = (days: Days, agent: AgentId) => (days.ago(0).s?.hourMs[agent] ?? []).map((ms) => ms / HOUR);
