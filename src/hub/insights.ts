/**
 * Insights for Overview: a few things worth knowing right now, told as stories (Stories.tsx).
 * Every rule reads the same history and live state the rest of the hub shows; the most useful win.
 * See docs/plans/2026-11-27-engagement-design.md.
 */
import { dayMonth, duration, money } from "../format";
import type { Live } from "../live";
import type { Prefs } from "../prefs";
import { AGENT_NAMES, CAN_APPROVE, HAS_LIMITS, type AgentId, type Mood } from "../types";
import { closest, TIER_NAMES, type Medal } from "./medals";
import { planValue, type Days, type StreakInfo } from "./model";

/** What a story draws. */
export type Art =
  | { kind: "lap"; value: number }
  | { kind: "week"; hours: number[] }
  | { kind: "orbit"; count: number; waiting?: boolean }
  | { kind: "left"; pct: number }
  | { kind: "run" }
  | { kind: "versus"; ratio: number }
  | { kind: "moon"; day: number }
  | { kind: "medal"; medal: Medal };

export interface Insight {
  id: string;
  /** How the moonlet feels about it. */
  mood: Mood;
  art: Art;
  /** What it's about, in a word or two. */
  kicker: string;
  title: string;
  sub: string;
  action?: { label: string; page: "progress" | "agents" | "history" };
  score: number;
}

const weekday = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long" });
const times = (x: number) => `${x.toFixed(1)}x`;

export function insights(days: Days, live: Live, prefs: Prefs, list: Medal[], streak: StreakInfo, connected: AgentId[], now = Date.now()): Insight[] {
  const out: Insight[] = [];
  const today = days.ago(0);
  const hour = new Date(now).getHours();
  const week = days.last(7);
  const lastSeven = [6, 5, 4, 3, 2, 1, 0].map((n) => days.ago(n).hours);

  // A plan limit running low, and where there's room instead.
  for (const a of HAS_LIMITS) {
    const five = live.limits[a]?.fiveHour;
    if (!five || five.leftPct >= 20) continue;
    const others = HAS_LIMITS.filter((b) => b !== a && live.limits[b]?.fiveHour).map((b) => [b, live.limits[b]!.fiveHour!.leftPct] as const).sort((x, y) => y[1] - x[1]);
    const room = others[0] && others[0][1] > 40 ? ` ${AGENT_NAMES[others[0][0]]} has ${Math.round(others[0][1])}% left.` : "";
    out.push({ id: `limit-${a}`, mood: "worried", art: { kind: "left", pct: five.leftPct }, kicker: "Running low", title: `${AGENT_NAMES[a]} has ${Math.round(five.leftPct)}% left in this 5-hour window`, sub: `It resets in ${duration(five.resetsAt - now)}.${room}`, score: 100 - five.leftPct });
  }

  // The streak at risk late in the day.
  if (hour >= 17 && !streak.today && streak.current >= 2) {
    out.push({
      id: "streak",
      mood: "worried",
      art: { kind: "moon", day: streak.current },
      kicker: "Your streak",
      title: `Your ${streak.current}-day streak needs one prompt today`,
      sub: streak.freezes ? `If not, a freeze covers today: you have ${streak.freezes}.` : "You have no freezes left, so today counts.",
      score: 92,
    });
  }

  // A medal close to its next tier.
  const near = closest(list);
  if (near && near.next && near.progress >= 0.8) {
    out.push({
      id: `medal-${near.id}`,
      mood: "curious",
      art: { kind: "medal", medal: near },
      kicker: "Almost there",
      title: `${near.name}, ${TIER_NAMES[near.level].toLowerCase()}, is close`,
      sub: `${near.toNext}. ${near.why}`,
      action: { label: "See medals", page: "progress" },
      score: 72 + near.progress * 10,
    });
  }

  // A record set today.
  const before = days.all.filter((d) => d.key !== today.key);
  const bestBefore = (pick: (s: NonNullable<typeof today.s>) => number) => Math.max(0, ...before.map((d) => (d.s ? pick(d.s) : 0)));
  if (today.s && before.length >= 3) {
    const run = today.s.longestTurnMs;
    if (today.maxParallel >= 3 && today.maxParallel > bestBefore((s) => s.maxParallel)) {
      out.push({ id: "rec-par", mood: "cheer", art: { kind: "orbit", count: today.maxParallel }, kicker: "New record today", title: `${today.maxParallel} sessions at once`, sub: "More than on any day before.", action: { label: "See medals", page: "progress" }, score: 78 });
    } else if (run >= 10 * 60_000 && run > bestBefore((s) => s.longestTurnMs)) {
      out.push({ id: "rec-run", mood: "cheer", art: { kind: "run" }, kicker: "New record today", title: `Your longest turn yet: ${duration(run)}`, sub: today.s.longestTurnProject ? `On ${today.s.longestTurnProject}, with no one at the keyboard.` : "With no one at the keyboard.", score: 76 });
    } else if (today.hours >= 2 && today.hours > Math.max(0, ...before.map((d) => d.hours))) {
      out.push({ id: "rec-day", mood: "cheer", art: { kind: "week", hours: lastSeven }, kicker: "New record today", title: `Your biggest day yet: ${duration(today.hours * 3_600_000)} of agent work`, sub: "And the day isn't over.", score: 74 });
    }
  }

  // Today against your usual same weekday.
  const same = [1, 2, 3, 4, 5, 6, 7, 8].map((w) => days.ago(w * 7)).filter((d) => d.active);
  if (same.length >= 3) {
    const usual = same.reduce((a, d) => a + d.tasks, 0) / same.length;
    if (today.tasks >= 5 && usual > 0 && today.tasks >= usual * 1.5) {
      out.push({ id: "weekday", mood: "hello", art: { kind: "versus", ratio: today.tasks / usual }, kicker: "Today", title: `${times(today.tasks / usual)} your usual ${weekday(today.date)}`, sub: `${today.tasks} tasks finished, against about ${Math.round(usual)} on a ${weekday(today.date)}.`, score: 60 });
    }
  }

  // Plan value: when it pays for itself, or how far past that you are.
  const value = planValue(days, prefs);
  if (value.price > 0) {
    if (value.paidOn) {
      out.push({ id: "plan", mood: "cheer", art: { kind: "lap", value: value.value / value.price }, kicker: "Plan value", title: `Your plan has given back ${times(value.value / value.price)} this month`, sub: `It paid for itself on ${dayMonth(value.paidOn)}.`, action: { label: "See plan value", page: "progress" }, score: 48 });
    } else if (value.value > 0) {
      const passed = new Date(now).getDate();
      const perDay = value.value / passed;
      const daysLeft = Math.ceil((value.price - value.value) / Math.max(perDay, 0.0001));
      const end = new Date(now);
      end.setDate(end.getDate() + daysLeft);
      const inMonth = end.getMonth() === new Date(now).getMonth();
      const monthDays = new Date(end.getFullYear(), new Date(now).getMonth() + 1, 0).getDate();
      out.push({
        id: "plan",
        mood: "hello",
        art: { kind: "lap", value: value.value / value.price },
        kicker: "Plan value",
        title: inMonth ? `At this pace your plan pays for itself on ${dayMonth(end)}` : `${money(value.value)} of work at API prices this month`,
        sub: inMonth ? `${Math.round((value.value / value.price) * 100)}% of the way there, at API prices.` : `Against ${money(value.price)} for your plan; at this pace about ${times((perDay * monthDays) / value.price)} by the end of the month.`,
        action: { label: "See plan value", page: "progress" },
        score: 44,
      });
    }
  } else if (today.cost > 0) {
    out.push({ id: "plan-add", mood: "curious", art: { kind: "lap", value: 0.62 }, kicker: "Plan value", title: "See what your plan gives back", sub: "Add the plan you pay for and Moonlet works out its value at API prices.", action: { label: "Add your plan", page: "agents" }, score: 30 });
  }

  // Requests answered in the agent's window while Approve from Moonlet is off.
  const asked = today.s?.approvals ?? 0;
  const off = CAN_APPROVE.filter((a) => connected.includes(a) && !prefs.approve[a]);
  if (asked >= 3 && off.length) {
    out.push({ id: "approve", mood: "curious", art: { kind: "orbit", count: asked, waiting: true }, kicker: "Waiting for you", title: `${asked} requests today`, sub: `Turn on Approve from Moonlet for ${off.map((a) => AGENT_NAMES[a]).join(" and ")} to answer from the card, without switching windows.`, action: { label: "Open Agents", page: "agents" }, score: 40 });
  }

  // The week so far closes the round; when there's nothing at all yet, how it starts.
  {
    const hours = week.reduce((a, d) => a + d.hours, 0);
    if (hours > 0) {
      const lead = (["claude", "codex", "cursor"] as AgentId[]).map((a) => [a, week.reduce((s, d) => s + d.byAgent[a], 0)] as const).sort((x, y) => y[1] - x[1])[0];
      out.push({ id: "week", mood: "neutral", art: { kind: "week", hours: lastSeven }, kicker: "Your week", title: `${duration(hours * 3_600_000)} of agent work this week`, sub: `${Math.round((lead[1] / hours) * 100)}% of it by ${AGENT_NAMES[lead[0]]}.`, action: { label: "See history", page: "history" }, score: 10 });
    } else if (!out.length) {
      out.push({ id: "start", mood: "hello", art: { kind: "orbit", count: 1 }, kicker: "Welcome", title: "Your first insights arrive with your first session", sub: "Send a prompt in any connected agent and watch it circle the orb.", score: 5 });
    }
  }

  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}
