import type { Session } from "./types";

/** "12s", "4m", "2h 14m", "3d" */
export function dur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function ago(ms: number): string {
  return ms < 45_000 ? "now" : dur(ms);
}

/** Calm, minute-level waiting time: no ticking seconds. */
export function waiting(ms: number): string {
  return ms < 60_000 ? "waiting" : `waiting ${dur(ms)}`;
}

/** A length of time in the hub: "41m", "2h 5m", and past two days "3d 8h". */
/** When a plan window resets: "resets in 3h", or "full again" once it has (usage.rs reports 0 then). */
export const resetsIn = (w: { resetsAt: number }, now: number) => (w.resetsAt > now ? `resets in ${duration(w.resetsAt - now)}` : "full again");
/** The same, starting a sentence. */
export const ResetsIn = (w: { resetsAt: number }, now: number) => {
  const s = resetsIn(w, now);
  return s[0].toUpperCase() + s.slice(1);
};

/** What a chat is called: its own title, or its folder's name until it has one. */
export const chatName = (s: { title?: string | null; project: string }) => s.title || s.project;
/** The folder (and branch) a chat works in, when its name doesn't already say. */
export const chatPlace = (s: { title?: string | null; project: string; branch?: string | null }) => (s.title && s.title !== s.project ? `In ${s.project}${s.branch ? `, on ${s.branch}` : ""}` : "");
export const helpersLine = (n?: number) => (n ? `${n} ${n === 1 ? "helper" : "helpers"}` : "");
/** What it's doing now: the step it's on (and how long, once that's a while), else the last thing it did. */
export const nowLine = (s: { status: string; summary: string; step?: string | null; stepSince?: number | null }, now: number) => {
  if (s.status !== "working" || !s.step) return s.summary;
  if (!s.stepSince || now - s.stepSince < 60_000) return s.step;
  // The time stays in view: a long step is cut, not its time.
  return `${s.step.length > 36 ? `${s.step.slice(0, 35).trimEnd()}…` : s.step}, ${duration(now - s.stepSince)}`;
};

interface Context {
  contextUsed?: number | null;
  contextMax?: number | null;
}
/** How full a chat is: a share when its agent says of how much, else how much it uses. */
export const contextLine = ({ contextUsed: used, contextMax: max }: Context) => (!used ? "" : max ? `${Math.min(100, Math.round((used / max) * 100))}% full` : `${tokens(used)} in use`);
export const contextTip = ({ contextUsed: used, contextMax: max }: Context) =>
  !used ? "" : max ? `This chat's memory: ${tokens(used)} of ${tokens(max)} tokens used` : `This chat's memory: ${tokens(used)} tokens used. Its agent doesn't say of how much.`;
/** Nearly full: the agent will soon have to shorten what it remembers. */
export const contextHigh = ({ contextUsed: used, contextMax: max }: Context) => !!used && !!max && used / max >= 0.85;

export function duration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  // Whole hours and days read as "2h" and "3d", not "2h 0m".
  if (m >= 48 * 60) return Math.floor((m % 1440) / 60) ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : `${Math.floor(m / 1440)}d`;
  if (m < 60) return `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`;
}

/** A short wait: "9s", "1m 20s". */
export function seconds(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** How long ago, in words: "just now", "40s ago", "4m ago", "3h ago", "yesterday". */
export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s < 5 ? "just now" : `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return s < 172_800 ? "yesterday" : `${Math.floor(s / 86_400)} days ago`;
}

/** Tokens as "1.04B", "277M", "1.84M", "740k", "9.8k", "980". A busy week of cache reads runs to billions. */
export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e8) return `${Math.round(n / 1e6)}M`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  return n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n));
}

/** Dollars: "$0.11", "$13", "$1,240". */
export function money(usd: number): string {
  return usd >= 100 ? `$${Math.round(usd).toLocaleString("en-US")}` : `$${usd.toFixed(usd >= 10 ? 0 : 2)}`;
}

/** "27 November"; `short`: "27 Nov". */
export const dayMonth = (d: Date, short = false) => d.toLocaleDateString("en-GB", { day: "numeric", month: short ? "short" : "long" });

/** "Friday 27 November". */
export const weekdayDate = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

function counts(sessions: Session[]) {
  const c = { "needs-you": 0, working: 0, done: 0, idle: 0 };
  for (const s of sessions) c[s.status]++;
  return c;
}

const needsText = (n: number) => `${n} ${n === 1 ? "needs" : "need"} you`;

/** `short`: the streak's day stands in front, so the line says the same in fewer words. */
export function headline(sessions: Session[], doneToday: number, agentMsToday = 0, short = false): { title: string; sub: string } {
  const c = counts(sessions);
  const n = sessions.length;
  const title = c["needs-you"] ? needsText(c["needs-you"]) : c.working ? `${c.working} working` : n ? "All caught up" : "Nothing running";
  const today = [doneToday ? `${doneToday} done${short ? "" : " today"}` : "", agentMsToday >= 60_000 ? `${dur(agentMsToday)} of ${short ? "" : "agent "}work` : ""].filter(Boolean);
  return { title, sub: today.length ? today.join(", ") : `${n} session${n === 1 ? "" : "s"}` };
}

/** Parts for the hover label, most urgent first. */
export function labelParts(sessions: Session[], doneToday: number): { status: Session["status"]; text: string }[] {
  const c = counts(sessions);
  const parts: { status: Session["status"]; text: string }[] = [];
  if (c["needs-you"]) parts.push({ status: "needs-you", text: needsText(c["needs-you"]) });
  if (c.working) parts.push({ status: "working", text: `${c.working} working` });
  if (doneToday) parts.push({ status: "done", text: `${doneToday} done today` });
  if (!parts.length) parts.push({ status: "idle", text: sessions.length ? "All quiet" : "Nothing running" });
  return parts;
}
