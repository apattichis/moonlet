import type { Dispatch } from "react";
import type { Action, State } from "./store";
import type { AgentId, Notice, Session, Status } from "./types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const LOOP_MS = 46_000;

function session(
  id: string,
  agent: AgentId,
  project: string,
  branch: string,
  status: Status,
  summary: string,
  seed: number,
  since: number,
): Session {
  return { id, agent, project, branch, status, summary, seed, since };
}

/** The browser preview's story: you run a small company with three agents. */
export function demoState(now = Date.now()): State {
  return {
    sessions: [
      { ...session("c1", "claude", "storefront", "main", "working", "Adding Apple Pay to checkout", 30, now - 4 * MIN), title: "Apple Pay at checkout", helpers: 2, step: "Running npm test", stepSince: now - 2 * MIN, contextUsed: 640_000, contextMax: 1_000_000 },
      session("c2", "claude", "billing-service", "main", "idle", "Waiting for your next prompt", 210, now - 25 * MIN),
      session("x1", "codex", "mobile-app", "release/2.4", "working", "Preparing the TestFlight build", 120, now - 9 * MIN),
      session("u1", "cursor", "landing-page", "main", "working", "Writing the pricing section", 300, now - 6 * MIN),
    ],
    notices: [],
    unseen: [],
    doneToday: 11,
    agentMsToday: 6 * HOUR + 48 * MIN,
    usage: {
      claude: { fiveHour: { leftPct: 62, resetsAt: now + 2 * HOUR + 14 * MIN }, weekly: { leftPct: 81, resetsAt: now + 3 * 24 * HOUR } },
      codex: { fiveHour: { leftPct: 24, resetsAt: now + 3 * HOUR + 40 * MIN }, weekly: { leftPct: 70, resetsAt: now + 5 * 24 * HOUR } },
      cursor: { weekly: { leftPct: 94, resetsAt: now + 50 * HOUR }, asOf: now - 19 * HOUR, recent: { tokens: 3_420_000, output: 214_000, cost: 38.4, partial: true } },
    },
  };
}

let seq = 0;
const patch = (id: string, p: Partial<Session>): Action => ({ type: "patch", id, patch: p, at: Date.now() });
const notify = (n: Omit<Notice, "id" | "at">): Action => ({ type: "notify", notice: { ...n, id: `n${++seq}`, at: Date.now() } });

const SCRIPT: [number, () => Action[]][] = [
  [2500, () => [patch("c2", { status: "working", summary: "Moving plans to usage-based pricing" })]],
  [6500, () => [
    patch("c2", { status: "needs-you", summary: "Wants to run", request: "npm run migrate" }),
    notify({ sessionId: "c2", agent: "claude", project: "billing-service", kind: "approval", text: "Wants to run", request: "npm run migrate" }),
  ]],
  [12000, () => [
    patch("x1", { status: "done", summary: "TestFlight build 2.4 is up for review" }),
    notify({ sessionId: "x1", agent: "codex", project: "mobile-app", kind: "done", text: "TestFlight build 2.4 is up for review" }),
  ]],
  [16000, () => [
    patch("c1", { status: "done", summary: "Apple Pay is live, 8 tests pass" }),
    notify({ sessionId: "c1", agent: "claude", project: "storefront", kind: "done", text: "Apple Pay is live, 8 tests pass" }),
  ]],
  [21000, () => [{ type: "upsert", session: session("x2", "codex", "metrics-dashboard", "main", "working", "Wiring up the revenue chart", 250, Date.now()) }]],
  [26000, () => [
    patch("u1", { status: "done", summary: "Pricing section is ready for review" }),
    notify({ sessionId: "u1", agent: "cursor", project: "landing-page", kind: "done", text: "Pricing section is ready for review" }),
  ]],
  [31000, () => [{ type: "usage", agent: "codex", usage: { fiveHour: { leftPct: 17, resetsAt: Date.now() + 3 * HOUR }, weekly: { leftPct: 69, resetsAt: Date.now() + 5 * 24 * HOUR } } }]],
  [36000, () => [patch("c1", { status: "working", summary: "Cleaning up the checkout styles" })]],
];

/** Plays the scripted demo in a loop. Returns a cleanup function. */
export function runDemo(dispatch: Dispatch<Action>): () => void {
  let timers: number[] = [];
  const loop = () => {
    timers = [];
    dispatch({ type: "reset", state: demoState() });
    for (const [t, make] of SCRIPT) timers.push(window.setTimeout(() => make().forEach(dispatch), t));
    timers.push(window.setTimeout(loop, LOOP_MS));
  };
  loop();
  return () => timers.forEach((t) => clearTimeout(t));
}

const REQUESTS = ["git push", "npm run migrate", "stripe listen", "docker compose up"];

/** A demo request, from an agent that can ask in Moonlet (Cursor answers in its own window). */
export function demoApproval(state: State, dispatch: Dispatch<Action>) {
  const s = state.sessions.find((x) => (x.status === "working" || x.status === "idle") && x.agent !== "cursor") ?? state.sessions[0];
  if (!s) return;
  const request = REQUESTS[seq % REQUESTS.length];
  dispatch(patch(s.id, { status: "needs-you", summary: "Wants to run", request }));
  dispatch(notify({ sessionId: s.id, agent: s.agent, project: s.project, kind: "approval", text: "Wants to run", request }));
}

export function demoDone(state: State, dispatch: Dispatch<Action>) {
  const s = state.sessions.find((x) => x.status === "working") ?? state.sessions[0];
  if (!s) return;
  const text = "Finished and left a summary in the chat";
  dispatch(patch(s.id, { status: "done", summary: text }));
  dispatch(notify({ sessionId: s.id, agent: s.agent, project: s.project, kind: "done", text }));
}
