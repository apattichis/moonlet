/**
 * Medals, made from your own numbers. Everything here is worked out from the history on every read: a tier
 * counts from the first day the history crossed it, so there's nothing to store, and the hub and the orb
 * always agree. See docs/plans/2026-11-27-engagement-design.md.
 */
import { dayMonth, duration, seconds } from "../format";
import { planPrice, type Prefs } from "../prefs";
import { AGENT_ORDER } from "../types";
import { daysAgo, NOVEL, type Day, type Days, type StreakInfo } from "./model";

export type Family = "orchestrate" | "delegate" | "handoff" | "respond" | "sustain";
export type MedalId = "conductor" | "fullorbit" | "worlds" | "autopilot" | "bigday" | "shipped" | "novelist" | "firsttry" | "clearbrief" | "unblocked" | "zerowait" | "unbroken" | "comeback" | "paid";

export const FAMILIES: { id: Family; name: string; about: string }[] = [
  { id: "orchestrate", name: "Orchestrate", about: "Many agents and projects at once" },
  { id: "delegate", name: "Delegate", about: "Work you hand over" },
  { id: "handoff", name: "Handoff", about: "Work that lands without fixes" },
  { id: "respond", name: "Respond", about: "How fast you unblock your agents" },
  { id: "sustain", name: "Sustain", about: "Coming back, and what it's worth" },
];

export const TIER_NAMES = ["Bronze", "Silver", "Gold"];

export interface Tier {
  /** The threshold, in the medal's own unit. */
  at: number;
  /** The threshold in words: "5 at once". */
  label: string;
  earned?: Date;
}

export interface Medal {
  id: MedalId;
  family: Family;
  name: string;
  /** Why it matters, in one sentence. */
  why: string;
  hidden: boolean;
  tiers: Tier[];
  /** Tiers earned: 0 to 3 (0 or 1 for a hidden medal). */
  level: number;
  /** 0 to 1 toward the next tier; 1 once every tier is earned. */
  progress: number;
  next?: Tier;
  /** Your best, in words: "5 at once, 27 Nov". Empty before there's anything. */
  best: string;
  /** Where you stand against the next tier: "3 of 5 at once". */
  toNext: string;
  /** The numbers its artwork is drawn from. */
  art: number[];
}

const HOUR = 3_600_000;
const MIN = 60_000;
const DAY = 86_400_000;
const n = (v: number) => Math.round(v).toLocaleString("en-GB");
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The highest value seen so far (or the running total), and the first day it reached each threshold. */
function climb(list: Day[], pick: (d: Day) => number, at: number[], cumulative: boolean) {
  let value = 0;
  let bestDay: Day | undefined;
  const earned: (Date | undefined)[] = at.map(() => undefined);
  for (const d of list) {
    const v = pick(d);
    if (cumulative) value += v;
    else if (v > value) {
      value = v;
      bestDay = d;
    }
    at.forEach((t, i) => {
      if (!earned[i] && value >= t) earned[i] = d.date;
    });
  }
  return { value, earned, bestDay };
}

function medal(base: Omit<Medal, "level" | "progress" | "next" | "tiers"> & { tiers: Tier[]; value: number }): Medal {
  const level = base.tiers.filter((t) => t.earned).length;
  const next = base.tiers[level];
  const { value, ...rest } = base;
  return { ...rest, level, next, progress: next ? clamp01(value / next.at) : 1 };
}

const tiers = (at: number[], label: (t: number) => string, earned: (Date | undefined)[]): Tier[] => at.map((t, i) => ({ at: t, label: label(t), earned: earned[i] }));

/** Agents that did any work on a day. */
const agentsOn = (d: Day) => AGENT_ORDER.filter((a) => d.byAgent[a] > 0 || (d.s?.tasks[a] ?? 0) > 0).length;

export function medals(days: Days, prefs: Prefs, streak: StreakInfo = days.streakInfo()): Medal[] {
  const all = days.all;
  const out: Medal[] = [];

  // Conductor: sessions working at once.
  {
    const at = [2, 3, 5];
    const c = climb(all, (d) => d.maxParallel, at, false);
    const next = at.find((t) => t > c.value);
    out.push(
      medal({
        id: "conductor",
        family: "orchestrate",
        name: "Conductor",
        why: "Parallel sessions are how agent work scales: while one thinks, another builds.",
        hidden: false,
        tiers: tiers(at, (t) => `${t} at once`, c.earned),
        value: c.value,
        best: c.bestDay ? `${c.value} at once, ${dayMonth(c.bestDay.date)}` : "",
        toNext: next ? `${c.value} of ${next} sessions at once` : `${c.value} at once`,
        art: [Math.max(1, c.value)],
      }),
    );
  }

  // Full orbit: different agents on the same day; gold is all three on ten days.
  {
    let max = 0;
    let threeDays = 0;
    const earned: (Date | undefined)[] = [undefined, undefined, undefined];
    let bestDay: Day | undefined;
    for (const d of all) {
      const k = agentsOn(d);
      if (k > max) {
        max = k;
        bestDay = d;
      }
      if (k >= 3) threeDays++;
      if (!earned[0] && max >= 2) earned[0] = d.date;
      if (!earned[1] && max >= 3) earned[1] = d.date;
      if (!earned[2] && threeDays >= 10) earned[2] = d.date;
    }
    const t: Tier[] = [
      { at: 2, label: "2 agents in a day", earned: earned[0] },
      { at: 3, label: "3 agents in a day", earned: earned[1] },
      { at: 10, label: "3 agents on 10 days", earned: earned[2] },
    ];
    const level = t.filter((x) => x.earned).length;
    out.push(
      medal({
        id: "fullorbit",
        family: "orchestrate",
        name: "Full orbit",
        why: "Each agent has its strengths; using them side by side is a skill.",
        hidden: false,
        tiers: t,
        value: level >= 2 ? threeDays : max,
        best: bestDay ? `${max} agents, ${dayMonth(bestDay.date)}` : "",
        toNext: level >= 2 ? `${Math.min(threeDays, 10)} of 10 days with all three` : `${max} of ${level ? 3 : 2} agents in a day`,
        art: [max, threeDays],
      }),
    );
  }

  // Many worlds: projects your agents worked in.
  {
    const at = [3, 10, 25];
    const seen = new Set<string>();
    const c = climb(all, (d) => {
      const before = seen.size;
      for (const p of d.s?.projects ?? []) seen.add(p.name);
      return seen.size - before;
    }, at, true);
    const next = at.find((t) => t > c.value);
    out.push(
      medal({
        id: "worlds",
        family: "orchestrate",
        name: "Many worlds",
        why: "Agents carry the context of every project you'd otherwise rebuild by hand.",
        hidden: false,
        tiers: tiers(at, (t) => `${t} projects`, c.earned),
        value: c.value,
        best: c.value ? `${c.value} projects` : "",
        toNext: next ? `${c.value} of ${next} projects` : `${c.value} projects`,
        art: [c.value],
      }),
    );
  }

  // Autopilot: the longest single turn.
  {
    const at = [10 * MIN, 30 * MIN, 2 * HOUR];
    const c = climb(all, (d) => d.s?.longestTurnMs ?? 0, at, false);
    const next = at.find((t) => t > c.value);
    const where = c.bestDay?.s?.longestTurnProject;
    out.push(
      medal({
        id: "autopilot",
        family: "delegate",
        name: "Autopilot",
        why: "Long unattended runs come from clear instructions and good context.",
        hidden: false,
        tiers: tiers(at, (t) => `a ${duration(t)} turn`, c.earned),
        value: c.value,
        best: c.bestDay ? `${duration(c.value)}${where ? ` on ${where}` : ""}, ${dayMonth(c.bestDay.date)}` : "",
        toNext: next ? `Longest turn ${duration(c.value)} of ${duration(next)}` : `Longest turn ${duration(c.value)}`,
        art: [c.value / (2 * HOUR)],
      }),
    );
  }

  // Big day: agent hours in one day.
  {
    const at = [2, 6, 12];
    const c = climb(all, (d) => d.hours, at, false);
    const next = at.find((t) => t > c.value);
    const hours = Array.from({ length: 24 }, (_, h) => AGENT_ORDER.reduce((sum, a) => sum + (c.bestDay?.s?.hourMs[a]?.[h] ?? 0), 0) / HOUR);
    out.push(
      medal({
        id: "bigday",
        family: "delegate",
        name: "Big day",
        why: "Agent hours add up beyond your own: a day can hold more work than you could type.",
        hidden: false,
        tiers: tiers(at, (t) => `${t} agent hours in a day`, c.earned),
        value: c.value,
        best: c.bestDay ? `${duration(c.value * HOUR)}, ${dayMonth(c.bestDay.date)}` : "",
        toNext: next ? `${duration(c.value * HOUR)} of ${next}h in a day` : `${duration(c.value * HOUR)} in a day`,
        art: hours,
      }),
    );
  }

  // Shipped: tasks finished, all time.
  {
    const at = [50, 500, 5000];
    const c = climb(all, (d) => d.tasks, at, true);
    const next = at.find((t) => t > c.value);
    out.push(
      medal({
        id: "shipped",
        family: "delegate",
        name: "Shipped",
        why: "A task is one piece of work you ask for, however many messages it takes. It counts once your agent changes files or runs commands for it, or works on it for two minutes. A question it answers by reading doesn't count.",
        hidden: false,
        tiers: tiers(at, (t) => `${n(t)} tasks`, c.earned),
        value: c.value,
        best: c.value ? `${n(c.value)} tasks` : "",
        toNext: next ? `${n(c.value)} of ${n(next)} tasks` : `${n(c.value)} tasks`,
        art: [c.value],
      }),
    );
  }

  // Novelist: tokens written, in novels.
  {
    const at = [1, 25, 250];
    const c = climb(all, (d) => d.output / NOVEL, at, true);
    const next = at.find((t) => t > c.value);
    const novels = (v: number) => (v < 10 ? v.toFixed(1) : n(v));
    out.push(
      medal({
        id: "novelist",
        family: "delegate",
        name: "Novelist",
        why: "A novel is about 120,000 tokens. This is how much your agents have written.",
        hidden: false,
        tiers: tiers(at, (t) => `${t} ${t === 1 ? "novel" : "novels"}`, c.earned),
        value: c.value,
        best: c.value >= 0.05 ? `${novels(c.value)} novels` : "",
        toNext: next ? `${novels(c.value)} of ${next} ${next === 1 ? "novel" : "novels"}` : `${novels(c.value)} novels`,
        art: [c.value],
      }),
    );
  }

  out.push(firstTry(days), clearBrief(days));
  out.push(unblocked(days));

  // Zero wait (hidden): an answer in under two seconds.
  {
    const day = all.find((d) => (d.s?.fastestApprovalMs ?? 0) > 0 && d.s!.fastestApprovalMs <= 2000);
    out.push(
      medal({
        id: "zerowait",
        family: "respond",
        name: "Zero wait",
        why: "You answered a request faster than most people read it.",
        hidden: true,
        tiers: [{ at: 1, label: "an answer in under 2 seconds", earned: day?.date }],
        value: day ? 1 : 0,
        best: day ? `${seconds(day.s!.fastestApprovalMs)}, ${dayMonth(day.date)}` : "",
        toNext: "",
        art: [day?.s?.fastestApprovalMs ?? 0],
      }),
    );
  }

  // Unbroken: the longest streak, freezes included.
  {
    const at = [7, 30, 100];
    const next = at.find((t) => t > streak.longest);
    out.push(
      medal({
        id: "unbroken",
        family: "sustain",
        name: "Unbroken",
        why: "Habits beat bursts: a little every day compounds.",
        hidden: false,
        tiers: tiers(at, (t) => `a ${t}-day streak`, at.map((t) => streak.reached[t])),
        value: streak.longest,
        best: streak.longest ? `${streak.longest} days in a row` : "",
        toNext: next ? `Best streak ${streak.longest} of ${next} days${streak.current ? `, now ${streak.current}` : ""}` : `${streak.longest} days in a row`,
        art: [streak.longest, streak.current],
      }),
    );
  }

  out.push(comeback(days));
  out.push(paid(days, prefs));
  return out;
}

/** Tasks that shipped with no correction, on days Moonlet counted corrections (older days can't say). */
export const firstTryOn = (d: Day) => Math.max(0, trackedTasks(d) - (d.s?.rework ? (d.s.steered ?? 0) : 0));

/** First try: tasks that needed no correction, all time. Counted per task, so splitting work up never helps. */
function firstTry(days: Days): Medal {
  const at = [10, 100, 500];
  const c = climb(days.all, firstTryOn, at, true);
  const next = at.find((t) => t > c.value);
  const tasks = days.all.reduce((a, d) => a + trackedTasks(d), 0);
  return medal({
    id: "firsttry",
    family: "handoff",
    name: "First try",
    why: "A task that needs no fixes usually started from a clear ask. It counts per task, not per message, so more calls or smaller messages never help.",
    hidden: false,
    tiers: tiers(at, (t) => `${n(t)} first-try tasks`, c.earned),
    value: c.value,
    best: c.value ? `${n(c.value)} of ${n(tasks)} tasks on the first try` : "",
    toNext: next ? `${n(c.value)} of ${n(next)} first-try tasks` : `${n(c.value)} first-try tasks`,
    art: [tasks ? c.value / tasks : 0],
  });
}

/** A day's tasks and its fixes from an unclear ask, on days Moonlet counted them (older days can't say). */
export const trackedTasks = (d: Day) => (d.s?.rework ? d.s.tracked || d.tasks : 0);
const unclearAsks = (d: Day) => (d.s?.rework ? (d.s.steersSpec ?? 0) : 0);

/** Fixes from an unclear ask per task, over a stretch of days, and how many tasks that covers. */
function briefRate(list: Day[]) {
  const tasks = list.reduce((a, d) => a + trackedTasks(d), 0);
  const spec = list.reduce((a, d) => a + unclearAsks(d), 0);
  return { tasks, spec, rate: tasks ? spec / tasks : 0 };
}

/** Clear ask: few fixes that come from an unclear ask, over 30 days with enough tasks. Lower is better. */
function clearBrief(days: Days): Medal {
  const goals = [
    { r: 0.3, min: 20 },
    { r: 0.15, min: 50 },
    { r: 0.05, min: 100 },
  ];
  const all = days.all;
  const earned: (Date | undefined)[] = goals.map(() => undefined);
  // A 30-day window sliding over the history, as for Unblocked.
  let from = 0;
  let tasks = 0;
  let spec = 0;
  for (let i = 0; i < all.length; i++) {
    tasks += trackedTasks(all[i]);
    spec += unclearAsks(all[i]);
    while (all[i].date.getTime() - all[from].date.getTime() >= 30 * DAY) {
      tasks -= trackedTasks(all[from]);
      spec -= unclearAsks(all[from]);
      from++;
    }
    goals.forEach((g, k) => {
      if (!earned[k] && tasks >= g.min && spec / tasks < g.r) earned[k] = all[i].date;
    });
  }
  const now = briefRate(days.last(30));
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  const t: Tier[] = goals.map((g, k) => ({ at: g.r, label: `under ${pct(g.r)} unclear asks, ${g.min}+ tasks`, earned: earned[k] }));
  const level = t.filter((x) => x.earned).length;
  const goal = goals[level];
  const progress = goal ? clamp01(Math.min(now.tasks / goal.min, now.rate ? goal.r / now.rate : now.tasks ? 1 : 0)) : 1;
  return {
    id: "clearbrief",
    family: "handoff",
    name: "Clear ask",
    why: "Fixes from an unclear or changing ask are the ones you can cut yourself. Say what done looks like up front.",
    hidden: false,
    tiers: t,
    level,
    next: t[level],
    progress,
    best: now.tasks ? `${now.spec} unclear asks over ${now.tasks} tasks, ${pct(now.rate)}` : "",
    toNext: !now.tasks
      ? "Counts from your next tasks on"
      : !goal
        ? `${pct(now.rate)} unclear asks`
        : now.tasks < goal.min
          ? `${now.tasks} of ${goal.min} tasks in 30 days`
          : `${pct(now.rate)} unclear asks, under ${pct(goal.r)} next`,
    art: [now.rate],
  };
}

/** Unblocked: your average answer over 30 days, with enough answers to count. Lower is better. */
function unblocked(days: Days): Medal {
  const goals = [
    { s: 60, min: 5 },
    { s: 20, min: 20 },
    { s: 8, min: 50 },
  ];
  const all = days.all;
  const earned: (Date | undefined)[] = goals.map(() => undefined);
  // A 30-day window sliding over the history.
  let from = 0;
  let count = 0;
  let ms = 0;
  for (let i = 0; i < all.length; i++) {
    count += all[i].s?.approvals ?? 0;
    ms += all[i].s?.approvalMs ?? 0;
    while (all[i].date.getTime() - all[from].date.getTime() >= 30 * DAY) {
      count -= all[from].s?.approvals ?? 0;
      ms -= all[from].s?.approvalMs ?? 0;
      from++;
    }
    goals.forEach((g, k) => {
      if (!earned[k] && count >= g.min && ms / count < g.s * 1000) earned[k] = all[i].date;
    });
  }
  const month = days.last(30);
  const nowCount = month.reduce((a, d) => a + (d.s?.approvals ?? 0), 0);
  const nowAvg = nowCount ? month.reduce((a, d) => a + (d.s?.approvalMs ?? 0), 0) / nowCount : 0;
  const t: Tier[] = goals.map((g, k) => ({ at: g.s, label: `under ${g.s}s on average, ${g.min}+ answers`, earned: earned[k] }));
  const level = t.filter((x) => x.earned).length;
  const goal = goals[level];
  const progress = goal ? clamp01(Math.min(nowCount / goal.min, nowAvg ? (goal.s * 1000) / nowAvg : 0)) : 1;
  return {
    id: "unblocked",
    family: "respond",
    name: "Unblocked",
    why: "Every second an agent waits for you is a second it isn't working.",
    hidden: false,
    tiers: t,
    level,
    next: t[level],
    progress,
    best: nowCount ? `${seconds(nowAvg)} average over ${nowCount} answers` : "",
    toNext: !goal ? `${seconds(nowAvg)} average` : nowCount < goal.min ? `${nowCount} of ${goal.min} answers in 30 days` : `${seconds(nowAvg)} average, under ${goal.s}s next`,
    art: [nowAvg / 1000],
  };
}

/** Comeback (hidden): three days in a row after a week or more away. */
function comeback(days: Days): Medal {
  const first = days.first;
  let earned: Date | undefined;
  if (first) {
    const span = Math.round((daysAgo(0).getTime() - first.date.getTime()) / DAY);
    let away = 0;
    let back = 0;
    let gap = false;
    for (let i = span; i >= 0 && !earned; i--) {
      const d = days.ago(i);
      if (d.active) {
        if (gap) {
          back++;
          if (back === 3) earned = d.date;
        }
        away = 0;
      } else {
        // A return that breaks before its third day starts over.
        if (back > 0) gap = false;
        away++;
        back = 0;
        if (away >= 7) gap = true;
      }
    }
  }
  return medal({
    id: "comeback",
    family: "sustain",
    name: "Comeback",
    why: "Three days in a row after a week away. The best streak is the one you restart.",
    hidden: true,
    tiers: [{ at: 1, label: "three days in a row after a week away", earned }],
    value: earned ? 1 : 0,
    best: earned ? `Back on ${dayMonth(earned)}` : "",
    toNext: "",
    art: [1],
  });
}

/** Paid in full: your plan against the same work at API prices, in your best calendar month. */
function paid(days: Days, prefs: Prefs): Medal {
  const at = [1, 3, 10];
  const paidAgents = AGENT_ORDER.filter((a) => (planPrice(prefs, a) ?? 0) > 0);
  const price = paidAgents.reduce((p, a) => p + (planPrice(prefs, a) ?? 0), 0);
  const earned: (Date | undefined)[] = at.map(() => undefined);
  let best = 0;
  let bestMonth = "";
  if (price > 0) {
    let month = "";
    let run = 0;
    for (const d of days.all) {
      const m = d.key.slice(0, 7);
      if (m !== month) {
        month = m;
        run = 0;
      }
      run += paidAgents.reduce((c, a) => c + (d.s?.cost[a] ?? 0), 0);
      const x = run / price;
      if (x > best) {
        best = x;
        bestMonth = d.date.toLocaleDateString("en-GB", { month: "long" });
      }
      at.forEach((t, i) => {
        if (!earned[i] && x >= t) earned[i] = d.date;
      });
    }
  }
  const next = at.find((t) => t > best);
  const x = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)}x`;
  return medal({
    id: "paid",
    family: "sustain",
    name: "Paid in full",
    why: "What your subscription bought: the same work at API prices, against what you pay.",
    hidden: false,
    tiers: tiers(at, (t) => `${t}x your plan in a month`, earned),
    value: best,
    best: price > 0 && best > 0.05 ? `${x(best)} your plan in ${bestMonth}` : "",
    toNext: price <= 0 ? "Add your plan on Agents to start" : next ? `${x(best)} of ${next}x in a month` : `${x(best)} your plan`,
    art: [best],
  });
}

/* ------------------------------------------------------------------ rank, style, and what's new */

/** The journey: from Earth to deep space, each stop reached with enough stars. */
export const RANKS: [number, string][] = [
  [0, "Earth"],
  [3, "Liftoff"],
  [7, "Low orbit"],
  [12, "High orbit"],
  [18, "Lunar transfer"],
  [25, "Far side"],
  [32, "Deep space"],
];
export const MAX_POINTS = 42;

/** Each tier lights a star: bronze one, silver two, gold three; a hidden medal lights three. */
export const points = (m: Medal) => (m.hidden ? m.level * 3 : m.level);

/** Where you are on the journey: the stars your medals lit, plus `bonus` (weekly challenges made). */
export function rank(list: Medal[], bonus = 0) {
  const total = list.reduce((a, m) => a + points(m), 0) + bonus;
  let i = 0;
  while (i + 1 < RANKS.length && total >= RANKS[i + 1][0]) i++;
  const [from, name] = RANKS[i];
  const next = RANKS[i + 1];
  return { stars: total, name, index: i, next: next ? { at: next[0], name: next[1] } : undefined, progress: next ? (total - from) / (next[0] - from) : 1 };
}

/** The visible medal closest to its next tier. */
export const closest = (list: Medal[]) => list.filter((m) => !m.hidden && m.next && m.progress > 0).sort((a, b) => b.progress - a.progress)[0];

export interface Style {
  name: string;
  about: string;
}

/** How you work with agents, from whichever signal is strongest against its own bar. */
export function builderStyle(days: Days, streak: StreakInfo): Style {
  const month = days.last(30).filter((d) => d.active);
  if (month.length < 3) return { name: "Explorer", about: "Finding your rhythm with agents" };
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  const answers = month.reduce((a, d) => a + (d.s?.approvals ?? 0), 0);
  const answerMs = answers ? month.reduce((a, d) => a + (d.s?.approvalMs ?? 0), 0) / answers : 0;
  const bestHours = Math.max(...month.map((d) => d.hours));
  const signals: [number, Style][] = [
    [avg(month.map((d) => d.maxParallel)) / 2.5, { name: "Orchestrator", about: "Runs several agents at once" }],
    [median(month.map((d) => d.s?.longestTurnMs ?? 0)) / (15 * MIN), { name: "Delegator", about: "Hands over long, clear tasks" }],
    [answers >= 10 && answerMs > 0 ? 15_000 / answerMs : 0, { name: "Quick draw", about: "Answers agents in seconds" }],
    [streak.current / 10, { name: "Steady", about: "Works with agents every day" }],
    [streak.current < 5 ? bestHours / 6 : 0, { name: "Sprinter", about: "Big days, then a breather" }],
  ];
  const [strength, style] = signals.sort((a, b) => b[0] - a[0])[0];
  return strength >= 1 ? style : { name: "Builder", about: "Steadily building with agents" };
}

/** Each earned tier as `id:level`, the unit a celebration is for. */
export const earnedKeys = (list: Medal[]) => list.flatMap((m) => Array.from({ length: m.level }, (_, i) => `${m.id}:${i + 1}`));

const SEEN = "moonlet.medals.seen";

/**
 * Tiers earned since you last saw your medals. The first time, everything already earned counts as new,
 * so your medals arrive with a moment of their own.
 */
export function unseen(list: Medal[]): string[] {
  let seen = new Set<string>();
  try {
    const v = JSON.parse(localStorage.getItem(SEEN) ?? "[]");
    if (Array.isArray(v)) seen = new Set(v);
  } catch {
    // A damaged record: treat everything earned as new once, then it's written fresh.
  }
  return earnedKeys(list).filter((k) => !seen.has(k));
}

export function markSeen(list: Medal[]) {
  localStorage.setItem(SEEN, JSON.stringify(earnedKeys(list)));
}
