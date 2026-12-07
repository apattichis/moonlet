/**
 * A made-up year for the browser preview and for marketing captures: the demo's small company with three agents
 * (src/hub/data.ts), never anyone's real projects. Claude Code from February, Codex joining in April, Grok Build in
 * September, a week off in August.
 */
import { dateKey } from "../model";
import type { AgentId } from "../../types";
import type { Year, YearDay, YearProject } from "./year";
import { today } from "./year";

const H = 3_600_000;
const PROJECTS: [string, AgentId, number][] = [
  ["storefront", "claude", 5],
  ["billing-service", "claude", 3],
  ["mobile-app", "codex", 4],
  ["support-bot", "claude", 2],
  ["landing-page", "cursor", 2],
  ["metrics-dashboard", "codex", 1.5],
  ["admin-panel", "codex", 1],
  ["email-flows", "cursor", 1],
];
/** Output tokens and value (USD) for an hour of each agent's work, as in the demo's history. */
const PER_HOUR: Record<AgentId, { output: number; cost: number }> = { claude: { output: 60_000, cost: 24 }, codex: { output: 45_000, cost: 11 }, cursor: { output: 40_000, cost: 9 } };
/** When the demo's agents work: afternoons, and late evenings. */
const SHAPE = [0.5, 0.2, 0, 0, 0, 0, 0, 0.1, 0.3, 0.8, 1, 1, 0.6, 0.8, 1, 1, 0.9, 0.7, 0.5, 0.6, 0.9, 1, 1, 0.8];

export function demoYear(year: number): Year {
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const now = today();
  const to = now.getFullYear() === year ? dateKey(now) : `${year}-12-31`;
  const days: YearDay[] = [];
  const projects = new Map<string, YearProject & { dates: Set<string> }>();
  for (let d = new Date(year, 1, 3, 12); dateKey(d) <= to; d.setDate(d.getDate() + 1)) {
    const date = dateKey(d);
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    const away = d.getMonth() === 7 && d.getDate() >= 9 && d.getDate() <= 17;
    if (away || rand() > (weekend ? 0.32 : 0.86)) continue;
    const ramp = Math.min(1, 0.45 + d.getMonth() * 0.06);
    const ms: Partial<Record<AgentId, number>> = { claude: (1 + rand() * 5) * ramp * H };
    if (d.getMonth() >= 3 && rand() < 0.75) ms.codex = (0.5 + rand() * 3) * ramp * H;
    if (d.getMonth() >= 8 && rand() < 0.6) ms.cursor = (0.3 + rand() * 2) * H;
    const total = Object.values(ms).reduce((a, b) => a + b, 0);
    const weights = SHAPE.map((w) => w * (0.6 + rand() * 0.8));
    const wsum = weights.reduce((a, b) => a + b, 0);
    const day: YearDay = {
      date,
      ms,
      prompts: {},
      tokens: {},
      output: {},
      cost: {},
      hourMs: weights.map((w) => Math.round((total * w) / wsum)),
      maxParallel: Object.keys(ms).length === 3 && rand() < 0.5 ? 3 : Object.keys(ms).length,
      estimated: false,
      projects: [],
    };
    const worked: [string, number][] = [];
    for (const [agent, v] of Object.entries(ms) as [AgentId, number][]) {
      day.prompts[agent] = Math.round((v / H) * (16 + rand() * 12));
      day.output[agent] = Math.round((v / H) * PER_HOUR[agent].output);
      day.tokens[agent] = day.output[agent]! * 40;
      day.cost[agent] = (v / H) * PER_HOUR[agent].cost;
      const mine = PROJECTS.filter((p) => p[1] === agent);
      const pick = mine[Math.floor(rand() * rand() * mine.length)];
      worked.push([pick[0], v]);
      const p = projects.get(pick[0]) ?? { name: pick[0], agent, ms: 0, prompts: 0, days: 0, dates: new Set<string>() };
      p.ms += v * pick[2] * 0.3;
      p.prompts += day.prompts[agent]!;
      p.dates.add(date);
      projects.set(pick[0], p);
    }
    day.projects = worked.sort((a, b) => b[1] - a[1]).map(([n]) => n);
    days.push(day);
  }
  const output = (agent: AgentId) => days.reduce((a, d) => a + (d.output[agent] ?? 0), 0);
  const cost = (agent: AgentId) => days.reduce((a, d) => a + (d.cost[agent] ?? 0), 0);
  const prompts = days.reduce((a, d) => a + Object.values(d.prompts).reduce((x, y) => x + y, 0), 0);
  return {
    year,
    to,
    firstEver: `${year}-02-03`,
    firstSure: true,
    firstAgent: "claude",
    projectCount: projects.size,
    days,
    projects: [...projects.values()].map(({ dates, ...p }) => ({ ...p, days: dates.size })).sort((a, b) => b.ms - a.ms),
    models: [
      { model: "claude-opus-5-5", agent: "claude" as AgentId, output: Math.round(output("claude") * 0.64), tokens: 0, cost: cost("claude") * 0.75 },
      { model: "gpt-5.5-codex", agent: "codex" as AgentId, output: output("codex"), tokens: 0, cost: cost("codex") },
      { model: "claude-sonnet-5-5", agent: "claude" as AgentId, output: Math.round(output("claude") * 0.36), tokens: 0, cost: cost("claude") * 0.25 },
      { model: "grok-4.7-build", agent: "cursor" as AgentId, output: output("cursor"), tokens: 0, cost: cost("cursor") },
    ].sort((a, b) => b.output - a.output),
    words: { prompts, typed: prompts * 19, please: 412, thanks: 96, sorry: 31, wtf: 38, why: 287, fix: 655 },
    goTos: [
      { text: "yes go ahead", count: 318 },
      { text: "continue", count: 204 },
      { text: "commit and push", count: 131 },
      { text: "try again", count: 97 },
      { text: "looks good", count: 64 },
    ],
    sources: [{ agent: "claude", kind: "chats", from: `${year}-02-03`, to }],
    moonletSince: `${year}-11-27`,
    approvals: 214,
    approvalMs: 214 * 9_000,
    fastestApprovalMs: 1_100,
    longest: { ms: 3.4 * H, date: `${year}-10-14`, project: "storefront", agent: "claude" },
    unpriced: [],
  };
}
