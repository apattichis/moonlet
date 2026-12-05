/**
 * The core's view of the present moment (sessions, limits, today's totals), as
 * both windows receive it. Desktop only: the browser preview runs on demo data.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AgentId, Ask, Question, RecentUse, Session, Status, Usage, UsageWindow } from "./types";

export const isTauri = "__TAURI_INTERNALS__" in window;

/** A session as the core sends it (the fields the interface uses). */
export interface CoreSession {
  id: string;
  agent: AgentId;
  project: string;
  branch: string | null;
  status: Status;
  since: number;
  summary: string;
  title: string | null;
  helpers: number;
  step: string | null;
  stepSince: number | null;
  contextUsed: number | null;
  contextMax: number | null;
  request: string | null;
  canAnswer: boolean;
  requestId: number;
  ask: Ask | null;
  options: string[];
  question: Question | null;
  unprompted: boolean;
  ranMs: number | null;
  seed: number;
}

interface CoreLimits {
  fiveHour?: UsageWindow;
  weekly?: UsageWindow;
  plan?: string;
  /** When they were read (Grok Build's come from Grok Bot's last look). */
  asOf?: number;
}

export interface Live {
  sessions: CoreSession[];
  limits: Partial<Record<AgentId, CoreLimits>>;
  tokensPerMinute: number;
  /** Recent tokens a minute: every 20 seconds on a fixed clock, then the rate right now. */
  pulse: number[];
  /** When the last 20-second sample was taken (the core's clock, ms). */
  pulseAt?: number;
  tasksToday: number;
  workingMsToday: number;
  lastEvent: Partial<Record<AgentId, number>>;
  /** Hook events (and "StatusLine") each agent has sent since Moonlet started. */
  hooksSeen: Partial<Record<AgentId, string[]>>;
  /** The last seven days, for agents whose plan limits Moonlet may not read (Grok Build without Grok Bot). */
  recent: Partial<Record<AgentId, RecentUse>>;
}

/** "expired": a request's wait ran out, so it has to be answered in the agent's own window now. */
export type Change = "started" | "working" | "activity" | "needs-you" | "expired" | "done" | "idle";

export const toSession = (s: CoreSession): Session => ({
  id: s.id,
  agent: s.agent,
  project: s.project,
  branch: s.branch ?? undefined,
  status: s.status,
  summary: s.summary,
  title: s.title ?? undefined,
  helpers: s.helpers || undefined,
  step: s.step ?? undefined,
  stepSince: s.stepSince ?? undefined,
  contextUsed: s.contextUsed ?? undefined,
  contextMax: s.contextMax ?? undefined,
  request: s.request ?? undefined,
  since: s.since,
  ranMs: s.ranMs ?? undefined,
  seed: s.seed,
  canAnswer: s.canAnswer,
  requestId: s.requestId || undefined,
  ask: s.ask ?? undefined,
  options: s.options.length ? s.options : undefined,
  question: s.question ?? undefined,
  unprompted: s.unprompted || undefined,
});

export const usageOf = (limits: Live["limits"], recent: Live["recent"] = {}): Record<AgentId, Usage> => ({
  claude: { fiveHour: limits.claude?.fiveHour, weekly: limits.claude?.weekly },
  codex: { fiveHour: limits.codex?.fiveHour, weekly: limits.codex?.weekly },
  cursor: { weekly: limits.cursor?.weekly, asOf: limits.cursor?.asOf, recent: recent.cursor },
});

interface CoreHandlers {
  live: (live: Live) => void;
  session: (change: Change, session: CoreSession) => void;
  removed: (id: string) => void;
}

/** Load the current state, then follow the core's events. Returns a cleanup. */
export function followCore(on: CoreHandlers): () => void {
  let active = true;
  void invoke<Live>("live").then((l) => active && on.live(l));
  const offs = [
    listen<Live>("moonlet:live", (e) => on.live(e.payload)),
    listen<{ change: Change; session: CoreSession }>("moonlet:session", (e) => on.session(e.payload.change, e.payload.session)),
    listen<string>("moonlet:removed", (e) => on.removed(e.payload)),
  ];
  return () => {
    active = false;
    offs.forEach((off) => void off.then((f) => f()));
  };
}

/** When the price lists were last downloaded (ms), shared with Settings. */
export const PRICES_AT = "moonlet.pricesAt";
const PRICE_SOURCES = [
  ["openrouter", "https://openrouter.ai/api/v1/models"],
  ["litellm", "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json"],
] as const;

/**
 * Keep model prices current: at most once a day, download the public price lists
 * (they're only downloaded; nothing is sent) and hand them to the core.
 */
export async function refreshPrices() {
  if (Date.now() - Number(localStorage.getItem(PRICES_AT) ?? 0) < 20 * 3_600_000) return;
  let ok = false;
  for (const [source, url] of PRICE_SOURCES) {
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) continue;
      await invoke<number>("update_prices", { source, body: await res.text() });
      ok = true;
    } catch {
      // Offline or the source is down: the built-in prices still work; try again later.
    }
  }
  if (ok) localStorage.setItem(PRICES_AT, String(Date.now()));
}
