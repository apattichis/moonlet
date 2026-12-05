import { dayMonth, tokens } from "../format";
import { AGENT_NAMES, type AgentId } from "../types";
import { dateKey, parseKey, type Days } from "./model";

/** Lean answers for one agent, as the core reports it (lean.rs Lean). */
export interface LeanStatus {
  agent: AgentId;
  /** Moonlet can add it to a file; Cursor keeps your rules in its own settings. */
  supported: boolean;
  on: boolean;
  /** The day it went on, YYYY-MM-DD. */
  since: string | null;
  path: string | null;
  /** About how many tokens the instruction file holds besides Moonlet's block. */
  fileTokens: number;
  rule: string;
}

/** Tasks each side needs before Moonlet says what changed. */
export const LEAN_MIN_TASKS = 20;
/** Days compared on each side of the day Lean answers went on. */
export const LEAN_DAYS = 14;
/** Past this, an instruction file is worth trimming: every session reads it before your first prompt. */
export const LARGE_FILE_TOKENS = 2_000;

/** The four kinds of tokens, in the core's order, in words. */
export const KINDS = [
  { label: "New input", sub: "prompts, files and tool results it hadn't read yet" },
  { label: "Read again", sub: "the conversation so far, from cache, every turn" },
  { label: "Saved to cache", sub: "so the next turn reads it at a tenth of the price" },
  { label: "Written", sub: "its answers, code and tool calls" },
] as const;

const shift = (key: string, n: number) => {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const pct = (x: number) => `${Math.round(x * 100)}%`;

export interface WeekMix {
  /** The four kinds' tokens, then their value at API prices. */
  tokens: number[];
  value: number[];
  total: number;
  /** Each kind's share: by value when there is one, since that's what plan limits weigh, else by tokens. */
  share: number[];
  byValue: boolean;
}

/** One agent's last seven days to `today`, by kind. `byValue` false counts tokens alone (Cursor's own models have no price). */
export function weekMix(days: Days, agent: AgentId, today: string, byValue = true): WeekMix {
  const from = shift(today, -6);
  const tok = [0, 0, 0, 0], value = [0, 0, 0, 0];
  for (const d of days.all) {
    const m = d.key >= from && d.key <= today ? d.s?.mix?.[agent] : undefined;
    if (!m) continue;
    [m.input, m.cacheRead, m.cacheWrite, m.output].forEach((t, i) => (tok[i] += t));
    m.value.forEach((v, i) => (value[i] += v));
  }
  const useValue = byValue && sum(value) > 0;
  const base = useValue ? value : tok, whole = sum(base);
  return { tokens: tok, value, total: sum(tok), share: base.map((x) => (whole ? x / whole : 0)), byValue: useValue };
}

/** What the split says, in a line: usually that reading, not writing, is most of it. */
export function mixLine(agent: AgentId, m: WeekMix, file?: string): string {
  const name = AGENT_NAMES[agent];
  const writing = m.share[3];
  if (writing >= 0.4) return `${pct(writing)} of ${name}'s use is writing answers and code, the part Lean answers trims.`;
  const fix = file ? `A fresh session for each new task and a shorter ${file} cut that part` : "A fresh session for each new task cuts that part";
  return `Most of ${name}'s use is reading: every turn reads the whole conversation again. ${fix}; shorter answers trim the ${pct(writing)} that's writing.`;
}

export interface LeanResult {
  /** Output tokens per finished task, before and after. */
  before: number;
  after: number;
  tasksBefore: number;
  tasksAfter: number;
  /** Both sides have enough tasks to say anything. */
  enough: boolean;
  /** after / before - 1: below zero is a saving. */
  change: number;
}

/**
 * Output tokens per finished task for `agent` in the two weeks before Lean answers went on (`since`) and the two
 * weeks after. The day it went on holds both kinds of answer, so it counts on neither side.
 */
export function leanResult(days: Days, agent: AgentId, since: string): LeanResult {
  const from = shift(since, -LEAN_DAYS), to = shift(since, LEAN_DAYS);
  const side = (keep: (k: string) => boolean) => {
    let out = 0, tasks = 0;
    for (const d of days.all) {
      if (!keep(d.key)) continue;
      out += d.s?.output[agent] ?? 0;
      tasks += d.s?.tasks[agent] ?? 0;
    }
    return { out, tasks };
  };
  const b = side((k) => k >= from && k < since), a = side((k) => k > since && k <= to);
  const before = b.tasks ? b.out / b.tasks : 0, after = a.tasks ? a.out / a.tasks : 0;
  return {
    before,
    after,
    tasksBefore: b.tasks,
    tasksAfter: a.tasks,
    enough: b.tasks >= LEAN_MIN_TASKS && a.tasks >= LEAN_MIN_TASKS && before > 0,
    change: before > 0 ? after / before - 1 : 0,
  };
}

/** Where the measurement stands, in a line. */
export function leanLine(r: LeanResult, since: string): string {
  const on = `On since ${dayMonth(parseKey(since))}.`;
  if (r.tasksBefore < LEAN_MIN_TASKS) return `${on} There weren't enough tasks in the two weeks before to compare with, so Moonlet shows output per task from here: ${r.tasksAfter ? `${tokens(r.after)} so far` : "after your next task"}.`;
  if (!r.enough) return `${on} Moonlet compares output per task with the two weeks before once ${LEAN_MIN_TASKS} tasks are done: ${r.tasksAfter} so far.`;
  if (r.change < -0.02) return `${tokens(r.after)} output tokens a task, down from ${tokens(r.before)}: ${pct(-r.change)} fewer than the two weeks before.`;
  return `${tokens(r.after)} output tokens a task, against ${tokens(r.before)} before: no saving yet.`;
}
