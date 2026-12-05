import type { AgentId, Notice, Session, Usage } from "./types";

export interface State {
  sessions: Session[];
  /** Visible notification stack, newest first. */
  notices: Notice[];
  /** Notices folded into the orb's check, newest first: each remembers its chat, so it goes when you reply there. */
  unseen: Notice[];
  /** Sessions that finished today. */
  doneToday: number;
  /** Total time agents spent working today (ms). */
  agentMsToday: number;
  usage: Record<AgentId, Usage>;
}

/**
 * Every change on screen goes through these actions: the core's events (live.ts)
 * on the desktop, the demo in the browser preview.
 */
export type Action =
  | { type: "upsert"; session: Session }
  | { type: "sync"; sessions: Session[] }
  | { type: "today"; tasks: number; ms: number }
  | { type: "patch"; id: string; patch: Partial<Session>; at: number }
  | { type: "remove"; id: string }
  /** You cleared it away: the chat, its card and its check. */
  | { type: "clear"; id: string }
  /** `quiet` (paused, or a full-screen app in front): counted on the orb's badge, no card. */
  | { type: "notify"; notice: Notice; quiet?: boolean }
  | { type: "fold" }
  | { type: "seen" }
  | { type: "open"; id: string; at: number }
  | { type: "answer"; id: string; allow: boolean; at: number }
  | { type: "usage"; agent: AgentId; usage: Usage }
  | { type: "reset"; state: State };

const MAX_NOTICES = 6;

/** Plain data compared by value (sessions and usage are small, flat-ish objects). */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const EMPTY: State = { sessions: [], notices: [], unseen: [], doneToday: 0, agentMsToday: 0, usage: { claude: {}, codex: {}, cursor: {} } };

/** You wrote in that chat since: it works, and not on its own. */
const replied = (s: Session | undefined) => s?.status === "working" && !s.unprompted;
/** Finished, or working again without a word from you. */
const finished = (s: Session | undefined) => !s || s.status === "done" || (s.status === "working" && !!s.unprompted);

/**
 * A card stays only while it's still true: a request while its session waits; a question until you reply; a finish
 * until you set that session working again (a one-shot run ends its session the moment it's done, and the news stands).
 */
const holds = (n: Notice, s: Session | undefined) =>
  n.kind === "nudge" ? true : n.question ? !replied(s) : n.kind === "approval" ? s?.status === "needs-you" : finished(s);

/** Drop cards that stopped being true; a request card follows whether it can still be answered here. */
function reconcile(notices: Notice[], sessions: Session[]): Notice[] {
  let changed = false;
  const next: Notice[] = [];
  for (const n of notices) {
    const s = sessions.find((x) => x.id === n.sessionId);
    if (n.preview) {
      next.push(n);
    } else if (!holds(n, s)) {
      changed = true;
    } else if (s && n.kind === "approval" && !n.question && n.canAnswer !== s.canAnswer) {
      changed = true;
      next.push({ ...n, canAnswer: s.canAnswer });
    } else {
      next.push(n);
    }
  }
  return changed ? next : notices;
}

/**
 * A folded notice stays until you've seen it: a request while its session waits; a finish until you reply there.
 * Going quiet or closing isn't seeing it.
 */
const unread = (n: Notice, s: Session | undefined) => n.preview || holds(n, s) || (n.kind === "done" && s?.status === "idle");

function stillUnseen(unseen: Notice[], sessions: Session[]): Notice[] {
  const next = unseen.filter((n) => unread(n, sessions.find((s) => s.id === n.sessionId)));
  return next.length === unseen.length ? unseen : next;
}

function applyPatch(s: Session, patch: Partial<Session>, at: number): Session {
  const statusChanged = patch.status !== undefined && patch.status !== s.status;
  const next: Session = { ...s, ...patch, since: statusChanged ? at : s.since };
  if (next.status !== "needs-you") next.request = next.ask = next.options = undefined;
  if (statusChanged && next.status === "done" && s.status === "working") next.ranMs = at - s.since;
  return next;
}

export function reducer(state: State, a: Action): State {
  switch (a.type) {
    case "upsert": {
      const exists = state.sessions.some((s) => s.id === a.session.id);
      const sessions = exists ? state.sessions.map((s) => (s.id === a.session.id ? a.session : s)) : [...state.sessions, a.session];
      return { ...state, sessions, notices: reconcile(state.notices, sessions), unseen: stillUnseen(state.unseen, sessions) };
    }
    case "sync": {
      // The core's full list wins, in the order they're already shown (new ones last).
      const at = new Map(state.sessions.map((s, i) => [s.id, i]));
      const sessions = [...a.sessions].sort((x, y) => (at.get(x.id) ?? Infinity) - (at.get(y.id) ?? Infinity) || x.since - y.since);
      // The core repeats itself every few seconds while agents work; nothing new means nothing to redraw.
      if (sessions.length === state.sessions.length && sessions.every((s, i) => same(s, state.sessions[i]))) return state;
      return { ...state, sessions, notices: reconcile(state.notices, sessions), unseen: stillUnseen(state.unseen, sessions) };
    }
    case "today":
      return state.doneToday === a.tasks && state.agentMsToday === a.ms ? state : { ...state, doneToday: a.tasks, agentMsToday: a.ms };
    case "patch": {
      let doneToday = state.doneToday;
      let agentMsToday = state.agentMsToday;
      const sessions = state.sessions.map((s) => {
        if (s.id !== a.id) return s;
        const next = applyPatch(s, a.patch, a.at);
        if (next.status === "done" && s.status !== "done") {
          doneToday++;
          agentMsToday += next.ranMs ?? 0;
        }
        return next;
      });
      return { ...state, sessions, doneToday, agentMsToday, unseen: stillUnseen(state.unseen, sessions) };
    }
    case "remove":
      // An ended session's request can't be answered any more; its finished card, or what it asked, is still worth seeing.
      return {
        ...state,
        sessions: state.sessions.filter((s) => s.id !== a.id),
        notices: state.notices.filter((n) => n.sessionId !== a.id || n.kind === "done" || n.question),
        unseen: state.unseen.filter((n) => n.sessionId !== a.id || n.kind === "done" || n.question),
      };
    case "clear":
      return {
        ...state,
        sessions: state.sessions.filter((s) => s.id !== a.id),
        notices: state.notices.filter((n) => n.sessionId !== a.id),
        unseen: state.unseen.filter((n) => n.sessionId !== a.id),
      };
    case "notify": {
      const ranMs = a.notice.kind === "done" ? state.sessions.find((s) => s.id === a.notice.sessionId)?.ranMs : undefined;
      const notice = ranMs ? { ...a.notice, ranMs } : a.notice;
      // The session may have moved on while this card was on its way (a request answered elsewhere).
      if (!notice.preview && !holds(notice, state.sessions.find((s) => s.id === notice.sessionId))) return state;
      const others = state.notices.filter((n) => n.sessionId !== notice.sessionId);
      // Its newest news replaces what the check still held for it.
      const unseen = state.unseen.filter((n) => n.sessionId !== notice.sessionId);
      if (a.quiet) return { ...state, unseen: [notice, ...unseen], notices: others };
      return { ...state, notices: [notice, ...others].slice(0, MAX_NOTICES), unseen };
    }
    case "fold":
      // A nudge just goes; it never waits on the badge.
      return state.notices.length ? { ...state, unseen: [...state.notices.filter((n) => n.kind !== "nudge"), ...state.unseen], notices: [] } : state;
    case "seen":
      return state.notices.length || state.unseen.length ? { ...state, unseen: [], notices: [] } : state;
    case "open":
      return {
        ...state,
        notices: state.notices.filter((n) => n.sessionId !== a.id),
        unseen: state.unseen.filter((n) => n.sessionId !== a.id),
        sessions: state.sessions.map((s) => (s.id === a.id && s.status === "done" ? applyPatch(s, { status: "idle" }, a.at) : s)),
      };
    case "answer":
      return {
        ...state,
        notices: state.notices.filter((n) => n.sessionId !== a.id),
        unseen: state.unseen.filter((n) => n.sessionId !== a.id),
        sessions: state.sessions.map((s) =>
          s.id !== a.id
            ? s
            : applyPatch(s, { status: "working", summary: a.allow ? `Running ${s.request ?? "the request"}` : "Trying another way" }, a.at),
        ),
      };
    case "usage":
      return same(state.usage[a.agent], a.usage) ? state : { ...state, usage: { ...state.usage, [a.agent]: a.usage } };
    case "reset":
      return a.state;
  }
}
