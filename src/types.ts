export type AgentId = "claude" | "codex" | "cursor";
export type Status = "working" | "needs-you" | "done" | "idle";
/** A request only the agent's own chat can take an answer to: a question, a plan to review, another choice. */
export type Ask = "question" | "plan" | "choice";

/** What a turn ended on asking you. */
export interface Question {
  text: string;
  options: string[];
}

export interface Session {
  id: string;
  agent: AgentId;
  project: string;
  branch?: string;
  status: Status;
  /** One short line: what it's doing, what it did, or what it wants. */
  summary: string;
  /** The chat's own title: two chats in one folder share a project, never a title. */
  title?: string;
  /** Helpers at work for it; they never have a dot of their own. */
  helpers?: number;
  /** The step it's on, and since when (ms). */
  step?: string;
  stepSince?: number;
  /** How much of its context it uses (tokens), and of how much when its agent says. */
  contextUsed?: number;
  contextMax?: number;
  /** Exact action an approval is about, e.g. "npm test". */
  request?: string;
  /** When the current status began (ms). */
  since: number;
  /** How long the last working stretch took, set when it finishes (ms). */
  ranMs?: number;
  /** Start angle on the orbit, in degrees. */
  seed: number;
  /** A permission request can be answered from Moonlet (approvals are on and its hook is waiting). */
  canAnswer?: boolean;
  /** Which request is waiting, so an answer settles exactly the one on screen. */
  requestId?: number;
  ask?: Ask;
  /** What a question lets you pick from. */
  options?: string[];
  /** What its last turn ended on asking you, until you reply or open the chat. */
  question?: Question;
  /** Working again without a word from you, so its finished card still stands. */
  unprompted?: boolean;
}

export interface UsageWindow {
  leftPct: number;
  resetsAt: number;
}

/** An agent's last seven days (stats.rs Recent): what Moonlet shows where it can't read plan limits (Grok Build without Grok Bot). */
export interface RecentUse {
  tokens: number;
  output: number;
  /** At API prices, for models a price list knows. */
  cost: number;
  /** Some tokens ran on models with no public price, so `cost` leaves them out. */
  partial: boolean;
}

export interface Usage {
  fiveHour?: UsageWindow;
  weekly?: UsageWindow;
  /** When the numbers were read, for a reading that can be old (Grok Build's, from Grok Bot's last look). */
  asOf?: number;
  recent?: RecentUse;
}

/** The mascot's expression on one of Moonlet's own cards (src/mascot.ts). */
export type Mood = "neutral" | "hello" | "sunrise" | "cheer" | "proud" | "worried" | "sleepy" | "curious";

export interface Notice {
  id: string;
  sessionId: string;
  agent: AgentId;
  /** A nudge is Moonlet's own card (src/nudges.ts): not tied to a session; `project` is its title. */
  kind: "approval" | "done" | "nudge";
  project: string;
  text: string;
  request?: string;
  /** For finished sessions: how long the agent ran (ms). */
  ranMs?: number;
  at: number;
  /** False when the request has to be answered in the agent's own window. */
  canAnswer?: boolean;
  requestId?: number;
  ask?: Ask;
  options?: string[];
  question?: Question;
  /** Settings' test card: not tied to a running session. */
  preview?: boolean;
  /** A nudge opens this hub page when clicked. */
  page?: string;
  /** A nudge's mascot expression. */
  mood?: Mood;
}

/** Cursor has been Grok Build since 30 November 2026; its id stays "cursor", so your history and settings carry on. */
export const AGENT_NAMES: Record<AgentId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Grok Build",
};

/** Inner orbit to outer: Claude Code, Codex, Grok Build. */
export const AGENT_ORDER: AgentId[] = ["claude", "codex", "cursor"];

/** Agents that can ask you to approve something in Moonlet. Grok Build's hooks can't take an answer. */
export const CAN_APPROVE: AgentId[] = ["claude", "codex"];

/** Agents that report plan limits Moonlet can read. Grok Build's week comes from the Grok Bot app, when it's installed. */
export const HAS_LIMITS: AgentId[] = ["claude", "codex", "cursor"];

/** Whether to show an agent's plan limits: Grok Build's only once Grok Bot has given a reading, its last 7 days until then. */
export const showsLimits = (a: AgentId, limits?: { weekly?: unknown }) => HAS_LIMITS.includes(a) && (a !== "cursor" || !!limits?.weekly);
