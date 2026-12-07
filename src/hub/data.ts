/**
 * Demo data for the browser preview: half a year of plausible history and a
 * live moment, in exactly the shapes the core sends. The desktop app never
 * uses it. The story: you run a small company with three agents.
 */
import type { CoreSession, Live } from "../live";
import { AGENT_ORDER, type AgentId } from "../types";
import type { LeanStatus } from "./lean";
import { dateKey, daysAgo, type DaySummary, type History, type Mix } from "./model";

let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const HOUR = 3_600_000;

const PROJECTS: [string, AgentId][] = [
  ["storefront", "claude"],
  ["billing-service", "claude"],
  ["support-bot", "claude"],
  ["mobile-app", "codex"],
  ["metrics-dashboard", "codex"],
  ["admin-panel", "codex"],
  ["landing-page", "cursor"],
  ["email-flows", "cursor"],
];

/** Each agent's share of a day's work, and what an hour of its work yields. */
const MIX: Record<AgentId, { share: number; output: number; cost: number; tasks: number }> = {
  claude: { share: 0.45, output: 60_000, cost: 24, tasks: 1.6 },
  codex: { share: 0.3, output: 45_000, cost: 11, tasks: 1.4 },
  cursor: { share: 0.25, output: 40_000, cost: 9, tasks: 1.8 },
};

/** Lean answers went on for Claude Code ten days ago, and cut its output by about a third (a plain "answer concisely" saves 38% in caveman's own test). */
const LEAN_DAYS_AGO = 10;
const LEAN_CUT = 0.66;

/**
 * What a day's output implies about the rest, the way a working session splits: the conversation read again from
 * cache every turn dwarfs everything else. Valued at Claude Opus prices per million: $5 in, $0.50 cache read,
 * $6.25 cache write, $25 out.
 */
function demoMix(output: number): Mix {
  const input = Math.round(output * 0.8), cacheRead = output * 150, cacheWrite = output * 4;
  return { input, cacheRead, cacheWrite, output, value: [input * 5e-6, cacheRead * 0.5e-6, cacheWrite * 6.25e-6, output * 25e-6] };
}

/** Same words as lean.rs RULE. */
const LEAN_RULE =
  "Answer concisely. Lead with the answer or the change, skip preamble and pleasantries, and don't restate the question or narrate routine steps. Finish a task with what changed and anything I need to do, in a few lines. Keep code, commands, file paths, error messages and quotes exact and complete, and when something needs a longer explanation, give it.";

/** The preview's switches: on for Claude Code, off for Codex, and Cursor's rule to copy by hand. */
export const DEMO_LEAN: LeanStatus[] = [
  { agent: "claude", supported: true, on: true, since: dateKey(daysAgo(LEAN_DAYS_AGO)), path: "~/.claude/CLAUDE.md", fileTokens: 3_140, rule: LEAN_RULE },
  { agent: "codex", supported: true, on: false, since: null, path: "~/.codex/AGENTS.md", fileTokens: 640, rule: LEAN_RULE },
  { agent: "cursor", supported: false, on: false, since: null, path: null, fileTokens: 0, rule: LEAN_RULE },
];

/** No days off in the last weeks, so the current streak is also the longest. */
const STREAK = 46;

/** Rework tracking began this many days ago in the preview. */
const REWORK_DAYS = 75;
/** Steady noise from a day and a slot, apart from `rand` so the rest of the demo stays as it was. */
const noise = (n: number, k: number) => {
  const x = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** Corrections on a demo day: briefs get clearer over the weeks, the agent's misses hold about steady. */
function demoRework(n: number, tasks: number, projects: { name: string; tasks?: number; steersSpec?: number; steersAgent?: number }[]) {
  if (n > REWORK_DAYS) return {};
  const specRate = 0.12 + 0.5 * (n / REWORK_DAYS);
  const agentRate = 0.18 + 0.08 * noise(n, 1);
  let steersSpec = 0;
  let steersAgent = 0;
  projects.forEach((p, i) => {
    const t = p.tasks ?? 0;
    // billing-service gets the vaguest briefs; the others even out.
    const lean = p.name === "billing-service" ? 1.8 : 1;
    p.steersSpec = Math.round(t * specRate * lean * (0.6 + 0.8 * noise(n, 10 + i)));
    p.steersAgent = Math.round(t * agentRate * (0.6 + 0.8 * noise(n, 30 + i)));
    steersSpec += p.steersSpec;
    steersAgent += p.steersAgent;
  });
  const steered = Math.min(tasks, Math.round((steersSpec + steersAgent) * 0.7));
  return { steersSpec, steersAgent, steered, rework: true };
}

/** A day of work: evenings heavier, weekends lighter, a few days off before the streak. */
function demoDay(n: number): DaySummary | undefined {
  const date = daysAgo(n);
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  if (n > STREAK && rand() < (weekend ? 0.4 : 0.1)) return undefined;
  // This week runs hotter than usual and today is a big day, so the preview shows the lift.
  const target = n === 0 ? 7.5 : (weekend ? 1 + rand() * 2.5 : 2.5 + rand() * 4.5) * (n <= 6 ? 1.4 : 1);
  // Today's work so far is spread over the hours that have passed, so the preview always has a full-looking day.
  const lastHour = n === 0 ? new Date().getHours() : 23;
  const shape = (h: number) => (h > lastHour ? 0 : lastHour < 9 ? 1 : h >= 9 && h <= 23 ? 1 + (h >= 20 ? 1.4 : 0) + (h >= 13 && h <= 16 ? 0.5 : 0) : h <= 1 ? 0.6 : 0);
  const weights = Array.from({ length: 24 }, (_, h) => shape(h) * (0.4 + rand()));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const hourMs = Object.fromEntries(AGENT_ORDER.map((a) => [a, Array(24).fill(0)])) as Record<AgentId, number[]>;
  weights.forEach((w, h) => {
    // Several sessions can share an hour, so one agent's hour may hold more than an hour of work.
    const ms = (w / sum) * target * HOUR;
    const jitter = AGENT_ORDER.map((a) => MIX[a].share * (0.75 + rand() * 0.5));
    const total = jitter.reduce((a, b) => a + b, 0);
    AGENT_ORDER.forEach((a, i) => (hourMs[a][h] = Math.round((ms * jitter[i]) / total)));
  });
  const agentMs = Object.fromEntries(AGENT_ORDER.map((a) => [a, hourMs[a].reduce((x, y) => x + y, 0)])) as Record<AgentId, number>;
  const per = (a: AgentId, k: number) => Math.round((agentMs[a] / HOUR) * k * (0.7 + rand() * 0.6));
  const by = (pick: (a: AgentId) => number) => Object.fromEntries(AGENT_ORDER.map((a) => [a, pick(a)])) as Record<AgentId, number>;
  const projects = PROJECTS.filter(() => rand() < 0.6).map(([name, agent]) => ({ name, agent, ms: 0, tasks: 0, chats: 1 }));
  for (const a of AGENT_ORDER) {
    const mine = projects.filter((p) => p.agent === a);
    mine.forEach((p) => (p.ms = Math.round(agentMs[a] / Math.max(1, mine.length))));
    mine.forEach((p) => (p.tasks = Math.max(1, Math.round((p.ms / HOUR) * MIX[a].tasks))));
  }
  const approvals = 2 + Math.round(rand() * 12);
  let output: Record<AgentId, number>;
  let tasks: Record<AgentId, number>;
  return {
    date: dateKey(date),
    agentMs,
    tasks: (tasks = by((a) => per(a, MIX[a].tasks))),
    sessions: by(() => 1 + Math.round(rand() * 3)),
    output: (output = by((a) => Math.round(per(a, MIX[a].output) * (a === "claude" && n < LEAN_DAYS_AGO ? LEAN_CUT : 1)))),
    cost: by((a) => per(a, MIX[a].cost)),
    mix: Object.fromEntries(AGENT_ORDER.map((a) => [a, demoMix(output[a])])),
    provisional: false,
    hourMs,
    projects: projects.filter((p) => p.ms > 0),
    // Today beats every earlier day, so the preview shows a new record.
    maxParallel: n === 0 ? 5 : 1 + Math.round(rand() * 3),
    approvals,
    approvalMs: approvals * Math.round(3_000 + rand() * 6_000),
    fastestApprovalMs: approvals ? Math.round(900 + rand() * 4_000) : 0,
    longestTurnMs: Math.round((8 + rand() * 100) * 60_000),
    longestTurnProject: PROJECTS[Math.floor(rand() * PROJECTS.length)][0],
    ...demoRework(n, AGENT_ORDER.reduce((a, x) => a + tasks[x], 0), projects),
  };
}

export function demoHistory(): History {
  seed = 7;
  const days: DaySummary[] = [];
  for (let n = 182; n >= 0; n--) {
    const d = demoDay(n);
    if (d) days.push(d);
  }
  return { days, unpriced: [] };
}

const session = (id: string, agent: AgentId, project: string, status: CoreSession["status"], minutes: number, summary: string, request: string | null = null): CoreSession => ({
  id,
  agent,
  project,
  branch: "main",
  status,
  since: Date.now() - minutes * 60_000,
  summary,
  title: null,
  helpers: 0,
  step: null,
  stepSince: null,
  contextUsed: null,
  contextMax: null,
  request,
  canAnswer: status === "needs-you",
  requestId: status === "needs-you" ? 1 : 0,
  ask: null,
  options: [],
  question: null,
  unprompted: false,
  ranMs: null,
  seed: id.charCodeAt(0) * 37,
});

/** The demo's tokens a minute at a moment: a function of time, so each look agrees with the last, like the core. */
const demoRate = (t: number) => Math.round(1650 + Math.sin(t / 90_000) * 520 + Math.sin(t / 34_000) * 160 + Math.sin(t / 9_000) * 60);

let drawn = false;

export function demoLive(): Live {
  // The demo history was always drawn after 36 random pulse values; keep those draws so it stays the same.
  if (!drawn) for (let i = 0; i < 36; i++) rand();
  drawn = true;
  const now = Date.now();
  const pulseAt = now - (now % 20_000);
  const pulse = [...Array.from({ length: 35 }, (_, i) => demoRate(pulseAt - (34 - i) * 20_000)), demoRate(now)];
  return {
    sessions: [
      session("c1", "claude", "billing-service", "needs-you", 2, "Wants to run", "npm run migrate"),
      session("u1", "cursor", "landing-page", "working", 6, "Writing the pricing section"),
      session("x1", "codex", "mobile-app", "working", 14, "Preparing the TestFlight build"),
      session("c2", "claude", "storefront", "working", 22, "Adding Apple Pay to checkout"),
    ],
    limits: {
      claude: { fiveHour: { leftPct: 62, resetsAt: now + 2.2 * HOUR }, weekly: { leftPct: 41, resetsAt: now + 80 * HOUR }, plan: "max" },
      codex: { fiveHour: { leftPct: 80, resetsAt: now + 3.6 * HOUR }, weekly: { leftPct: 55, resetsAt: now + 120 * HOUR }, plan: "pro" },
      // Grok Build's week, as the Grok Bot app last read it.
      cursor: { weekly: { leftPct: 94, resetsAt: now + 50 * HOUR }, plan: "premium", asOf: now - 19 * HOUR },
    },
    tokensPerMinute: pulse[35],
    pulse,
    pulseAt,
    tasksToday: 11,
    workingMsToday: 6.8 * HOUR,
    lastEvent: { claude: now - 2_000, codex: now - 400, cursor: now - 1_200 },
    hooksSeen: {
      claude: ["SessionStart", "UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop", "StatusLine"],
      codex: ["SessionStart", "UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop"],
      cursor: ["sessionStart", "beforeSubmitPrompt", "postToolUse", "afterAgentResponse", "stop"],
    },
    recent: { cursor: { tokens: 3_420_000, output: 214_000, cost: 38.4, partial: true } },
  };
}
