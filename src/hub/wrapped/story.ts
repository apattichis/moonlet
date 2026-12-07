/**
 * The story your recap tells, worked out from your year: every number a slide shows, your type and why, and which
 * slides have enough to say. Pure, so it's tested on made-up years (story.test.ts).
 */
import { AGENT_NAMES, AGENT_ORDER, type AgentId } from "../../types";
import { WORDS } from "../model";
import type { Words, Year, YearDay } from "./year";

export type SlideId = "hello" | "flight" | "crew" | "model" | "projects" | "biggest" | "hours" | "worth" | "type" | "words" | "sky" | "card";
export type PersonaId = "night" | "early" | "conductor" | "marathon" | "weekend" | "explorer" | "loyalist" | "steady" | "builder";

/** Apollo 11, Earth to the Moon and back: 195 hours (flights.ts). */
export const APOLLO_HOURS = 195;
/** About how many words a novel has. */
export const NOVEL_WORDS = 90_000;
const H = 3_600_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface Persona {
  id: PersonaId;
  name: string;
  /** What the type means. */
  about: string;
  /** Why you're it: your own numbers, the strongest first. */
  why: string[];
  /** Other types you came close to. */
  also: string[];
}

export interface Facts {
  year: number;
  to: string;
  /** How the story opens: your first session ever (this year), already using agents before it, or the oldest log left. */
  opener: { kind: "first" | "before" | "logs"; date: string; agent: AgentId | null };
  activeDays: number;
  hours: number;
  /** The last day whose hours are estimated from its prompts. */
  estimatedUntil: string | null;
  agents: { id: AgentId; hours: number; share: number; top: string | null }[];
  /** The top three by what they wrote; `share` of everything written. */
  models: { name: string; agent: AgentId; share: number; output: number }[];
  /** The top five. */
  projects: { name: string; agent: AgentId; hours: number; prompts: number; days: number }[];
  projectCount: number;
  biggest: { date: string; hours: number; prompts: number; projects: string[]; parallel: number; estimated: boolean } | null;
  /** Hours by hour of the day. */
  byHour: number[];
  peakHour: number;
  output: number;
  words: number;
  novels: number;
  value: number;
  persona: Persona;
  typed: Words;
  goTos: { text: string; count: number }[];
  /** The question you asked your agents most, like "whats left". */
  question: { text: string; count: number } | null;
  sky: { date: string; day: number; hours: number }[];
  moonletSince: string | null;
  maxParallel: number;
  /** The longest an agent worked on one prompt (hours). */
  longest: number;
  covers: { from: string; to: string };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const dayMs = (d: YearDay) => sum(Object.values(d.ms) as number[]);
const local = (date: string) => new Date(`${date}T12:00:00`);

/** "29 January". */
export const longDate = (date: string) => {
  const d = local(date);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
/** "Thursday". */
export const weekday = (date: string) => WEEKDAYS[local(date).getDay()];
/** 0 for 1 January. */
export const dayOfYear = (date: string) => Math.round((local(date).getTime() - new Date(local(date).getFullYear(), 0, 1, 12).getTime()) / 86_400_000);

export const pct = (f: number) => `${Math.round(f * 100)}%`;
/** "405", "13.6", "45 minutes" as hours read aloud. */
export function hoursText(h: number): string {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} minutes`;
  if (h < 10) return `${(Math.round(h * 10) / 10).toLocaleString("en-US")} hours`;
  return `${Math.round(h).toLocaleString("en-US")} hours`;
}
/** 37,040,000 as "37 million"; 12,400 as "12,400". */
export function bigText(n: number): string {
  if (n >= 1e9) return `${(Math.round(n / 1e8) / 10).toLocaleString("en-US")} billion`;
  if (n >= 1e6) return `${(Math.round(n / 1e5) / 10).toLocaleString("en-US")} million`;
  return Math.round(n).toLocaleString("en-US");
}
/** "$7,197". */
export const dollars = (usd: number) => `$${Math.round(usd).toLocaleString("en-US")}`;

function cap(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** "claude-opus-5-5" as "Claude Opus 5.5", "gpt-5-6-sol" as "GPT-5.6 Sol", "gpt-5.5-codex" as "GPT-5.5 Codex". */
export function modelName(id: string): string {
  const parts = id.replace(/\./g, "-").split("-");
  const out: string[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (/^\d+$/.test(p) && last && /\d$/.test(last)) out[out.length - 1] = `${last}.${p}`;
    else if (/^\d/.test(p) && last === "GPT") out[out.length - 1] = `GPT-${p}`;
    else out.push(p === "gpt" ? "GPT" : /^\d/.test(p) ? p : cap(p));
  }
  return out.join(" ");
}

/** "12am", "9am", "12pm", "11pm". */
export const hourName = (h: number) => (h === 0 ? "12am" : h < 12 ? `${h}am` : h === 12 ? "12pm" : `${h - 12}pm`);

const NAMES: Record<PersonaId, string> = {
  night: "Night Owl",
  early: "Early Bird",
  conductor: "Conductor",
  marathon: "Marathoner",
  weekend: "Weekend Warrior",
  explorer: "Explorer",
  loyalist: "Loyalist",
  steady: "Steady Hand",
  builder: "Builder",
};
const ABOUT: Record<PersonaId, string> = {
  night: "Your agents do most of their work late at night, on your hours.",
  early: "Your agents get going early in the morning, before most people start.",
  conductor: "You keep several agents working at the same time.",
  marathon: "You give your agents long, deep jobs and let them run.",
  weekend: "A lot of your building happens on weekends.",
  explorer: "You start a lot of things: many projects, in many directions.",
  loyalist: "You go deep on one thing at a time.",
  steady: "You show up almost every day, and it adds up.",
  builder: "A bit of everything, spread across the year.",
};

/** Your type: each rule scores how far past its threshold you are, the highest of at least 1 wins (under all of them,
 *  The Builder), and the ones close behind are the types you're also a bit of. */
/** Replies anyone sends, like "yes", "go ahead" or "please continue": they say nothing about the work. */
const FILLER = new Set(
  "all yes yeah yep yup y ok okay k sure go ahead on do it that this the and so now continue proceed next done update fix please thanks thank you thx ty good great nice cool perfect fine right correct exactly keep going again try more looks look lgtm wtf why what hmm ah oh no nope stop wait".split(" "),
);
/** A prompt with at least one word of its own. */
export const says = (text: string) => text.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean).some((w) => !FILLER.has(w));

/** Words a prompt opens with that change nothing about it: "yes, commit and push" is "commit and push". */
const LEAD = new Set("yes yeah yep yup ok okay k sure so and now also then alright great cool perfect nice good please".split(" "));
const QUESTION = new Set("what whats how hows why when where is are can could did does will should any".split(" "));

/** Your go-tos with "yes, ..." and "ok ..." folded into the prompt they lead and the filler gone, most sent first. */
export function goTosOf(raw: { text: string; count: number }[]) {
  const by = new Map<string, number>();
  for (const g of raw) {
    const words = g.text.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean);
    while (words.length > 1 && LEAD.has(words[0])) words.shift();
    const text = words.join(" ");
    if (says(text)) by.set(text, (by.get(text) ?? 0) + g.count);
  }
  return [...by].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}
/** A go-to that asks something, like "whats left" or "hows it going". */
export const isQuestion = (text: string) => QUESTION.has(text.split(" ")[0]);

export function persona(f: Omit<Facts, "persona">, hideNames: boolean): Persona {
  const total = sum(f.byHour) || 1;
  const night = (f.byHour[22] + f.byHour[23] + f.byHour[0] + f.byHour[1] + f.byHour[2] + f.byHour[3]) / total;
  const early = (f.byHour[5] + f.byHour[6] + f.byHour[7] + f.byHour[8]) / total;
  const [a0, a1] = f.agents;
  const second = a1?.share ?? 0;
  const avgDay = f.hours / Math.max(1, f.activeDays);
  const weekend = f.sky.filter((d) => [0, 6].includes(local(d.date).getDay())).length / Math.max(1, f.activeDays);
  const top = f.projects[0];
  const topShare = top && f.hours ? top.hours / f.hours : 0;
  const span = Math.max(1, dayOfYear(f.to) - dayOfYear(f.covers.from) + 1);
  const steady = f.activeDays / span;
  const topName = hideNames ? "one project" : top?.name;
  const evidence: Record<Exclude<PersonaId, "builder">, [number, string[]]> = {
    night: [night / 0.3, [`${pct(night)} of your agents' hours were between 10 pm and 4 am`, `Your busiest hour: ${hourName(f.peakHour)}`]],
    early: [early / 0.25, [`${pct(early)} of your agents' hours were between 5 and 9 in the morning`, `Your busiest hour: ${hourName(f.peakHour)}`]],
    conductor: [
      Math.max(second / 0.15, f.maxParallel / 3),
      [
        ...(f.maxParallel >= 2 ? [`${f.maxParallel} agents working at once on your busiest days`] : []),
        ...(a1 ? [`${AGENT_NAMES[a0.id]} did ${pct(a0.share)} of the hours, ${AGENT_NAMES[a1.id]} ${pct(a1.share)}`] : []),
      ],
    ],
    marathon: [avgDay / 4, [`${hoursText(avgDay)} of agent work on an average day`, ...(f.longest >= 1 ? [`Your longest single run: ${hoursText(f.longest)}`] : [])]],
    weekend: [weekend / 0.3, [`${pct(weekend)} of your working days were on a weekend`]],
    explorer: [f.projectCount / 15, [`${f.projectCount} different projects this year`, ...(top ? [`Even your top one took only ${pct(topShare)} of the time`] : [])]],
    loyalist: [topShare / 0.5, [`${pct(topShare)} of your agents' time went to ${topName}`]],
    steady: [f.activeDays >= 30 ? steady / 0.5 : 0, [`You worked on ${f.activeDays} of the ${span} days since ${longDate(f.covers.from)}`]],
  };
  const ranked = (Object.entries(evidence) as [Exclude<PersonaId, "builder">, [number, string[]]][]).sort((x, y) => y[1][0] - x[1][0]);
  const [id, [score, why]] = ranked[0];
  const also = ranked.slice(1).filter(([, [s]]) => s >= 0.8).slice(0, 2).map(([k]) => NAMES[k]);
  if (score < 1 || f.activeDays < 3) {
    return { id: "builder", name: NAMES.builder, about: ABOUT.builder, why: [`${f.activeDays} days of work with your agents`, `${hoursText(f.hours)} of agent time`], also: ranked.filter(([, [s]]) => s >= 0.7).slice(0, 2).map(([k]) => NAMES[k]) };
  }
  return { id, name: NAMES[id], about: ABOUT[id], why: why.slice(0, 2), also };
}

/** Everything the slides show. `hideNames` keeps project names out of the words (the slides draw them themselves). */
export function facts(y: Year, hideNames = false): Facts {
  const days = y.days.filter((d) => dayMs(d) > 0 || sum(Object.values(d.prompts) as number[]) > 0);
  const hours = sum(days.map(dayMs)) / H;
  const byAgent = AGENT_ORDER.map((id) => ({ id, ms: sum(days.map((d) => d.ms[id] ?? 0)) }));
  const agents = byAgent
    .filter((a) => a.ms / H >= 0.25)
    .map((a) => ({ id: a.id, hours: a.ms / H, share: hours ? a.ms / H / hours : 0, top: y.projects.find((p) => p.agent === a.id)?.name ?? null }))
    .sort((a, b) => b.hours - a.hours);
  const written = sum(y.models.map((m) => m.output));
  const models = y.models.slice(0, 3).map((m) => ({ name: modelName(m.model), agent: m.agent, share: written ? m.output / written : 0, output: m.output }));
  const measured = days.filter((d) => !d.estimated);
  const pool = measured.length ? measured : days;
  const big = pool.length ? pool.reduce((a, b) => (dayMs(b) > dayMs(a) ? b : a)) : null;
  const byHour = Array.from({ length: 24 }, (_, h) => sum(days.map((d) => d.hourMs[h] ?? 0)) / H);
  const output = sum(days.map((d) => sum(Object.values(d.output) as number[])));
  const first = days[0]?.date ?? y.to;
  const jan1 = `${y.year}-01-01`;
  const opener: Facts["opener"] =
    y.firstEver && y.firstEver < jan1
      ? { kind: "before", date: jan1, agent: y.firstAgent }
      : y.firstEver && y.firstSure
        ? { kind: "first", date: y.firstEver, agent: y.firstAgent }
        : { kind: "logs", date: y.firstEver && y.firstEver < first ? y.firstEver : first, agent: y.firstAgent };
  const estimated = days.filter((d) => d.estimated);
  const base: Omit<Facts, "persona"> = {
    year: y.year,
    to: y.to,
    opener,
    activeDays: days.length,
    hours,
    estimatedUntil: estimated.length ? estimated[estimated.length - 1].date : null,
    agents,
    models,
    projects: y.projects.slice(0, 5).map((p) => ({ name: p.name, agent: p.agent, hours: p.ms / H, prompts: p.prompts, days: p.days })),
    projectCount: y.projectCount,
    biggest: big && {
      date: big.date,
      hours: dayMs(big) / H,
      prompts: sum(Object.values(big.prompts) as number[]),
      projects: big.projects,
      parallel: big.maxParallel,
      estimated: big.estimated,
    },
    byHour,
    peakHour: byHour.indexOf(Math.max(...byHour)),
    output,
    words: output * WORDS,
    novels: (output * WORDS) / NOVEL_WORDS,
    value: sum(days.map((d) => sum(Object.values(d.cost) as number[]))),
    typed: y.words,
    goTos: goTosOf(y.goTos ?? []).slice(0, 8),
    question: goTosOf(y.goTos ?? []).find((g) => isQuestion(g.text)) ?? null,
    sky: days.map((d) => ({ date: d.date, day: dayOfYear(d.date), hours: dayMs(d) / H })),
    moonletSince: y.moonletSince,
    maxParallel: Math.max(0, ...days.map((d) => d.maxParallel)),
    longest: (y.longest?.ms ?? 0) / H,
    covers: { from: first, to: y.to },
  };
  return { ...base, persona: persona(base, hideNames) };
}

/** The slides with something to say, in order. Under a week of work it's a short one: hello, your words, your card. */
export function pick(f: Facts): SlideId[] {
  if (!f.activeDays) return [];
  const talks = f.typed.prompts >= 20 || f.goTos.length > 0;
  if (f.activeDays < 7) return ["hello", ...(talks ? (["words"] as const) : []), "card"];
  const has: Record<SlideId, boolean> = {
    hello: true,
    flight: f.hours >= 1,
    crew: f.agents.length > 0 && f.hours >= 1,
    model: f.models.length > 0 && f.models[0].output > 0,
    projects: f.projects.length >= 3,
    biggest: !!f.biggest && f.biggest.hours >= 0.5,
    hours: f.hours >= 3,
    worth: f.output > 0,
    type: f.activeDays >= 3,
    words: talks,
    sky: f.activeDays >= 3,
    card: true,
  };
  return (Object.keys(has) as SlideId[]).filter((id) => has[id]);
}
