/**
 * Moonlet by keyboard, the way Alt+Tab works. Hold Alt and tap the key above Tab: the panel opens on the chat that needs
 * you most, and each tap moves on. Let go of Alt and you're in that chat. A quick tap goes straight there, with no panel
 * in between. In the panel only Alt with a letter does something to a chat, so typing by accident never can.
 */
import type { Session } from "./types";

/** Let go within this (ms) and it was a quick tap: the panel never shows. */
export const QUICK_MS = 180;

/** One hold of the shortcut's Alt: how often you tapped, and whether you answered a request in it. */
export interface Hold {
  taps: number;
  answered: boolean;
}
export const NO_HOLD: Hold = { taps: 0, answered: false };
export const tapped = (h: Hold): Hold => ({ taps: h.taps + 1, answered: false });
export const answeredIn = (h: Hold): Hold => ({ taps: h.taps, answered: true });

/** What letting go of Alt does: opens the chat you're on, or, after an answer, takes you back to what you were doing. */
export const letGo = (h: Hold): "open" | "close" | "nothing" => (h.answered ? "close" : h.taps ? "open" : "nothing");

/** A key answers only this long (ms) after what it would answer came up: never something you haven't seen. */
export const SEEN_MS = 400;

const rank = (s: Session) => (s.status === "needs-you" || s.question ? 0 : s.status === "done" ? 1 : s.status === "working" ? 2 : 3);

/** The chat you're most likely in: the last one you opened from Moonlet or sent a prompt to. */
export function hereNow(sessions: Session[], opened: Record<string, number>): string | undefined {
  const at = (s: Session) => Math.max(opened[s.id] ?? 0, s.status === "working" ? s.since : 0);
  return sessions.filter((s) => at(s) > 0).sort((a, b) => at(b) - at(a))[0]?.id;
}

/**
 * Where a tap goes first: a chat that needs you (longest waiting first), one that finished, then the rest, newest first.
 * The chat you're in comes last, as in Alt+Tab, unless it has asked you something since you opened it.
 */
export function firstChat(sessions: Session[], opened: Record<string, number>): string | undefined {
  const order = [...sessions].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.since - b.since : b.since - a.since));
  const here = hereNow(sessions, opened);
  const unseen = (s: Session) => rank(s) === 0 && (opened[s.id] ?? 0) < s.since;
  return (order.find((s) => s.id !== here || unseen(s)) ?? order[0])?.id;
}

/** Every chat's row, top to bottom, those just cleared and still leaving too. */
const everyRow = () => [...document.querySelectorAll<HTMLElement>(".panel-body .pin, .panel-body .row")];
const leaving = (row: HTMLElement) => "gone" in row.dataset;
/** The panel's chats, top to bottom. */
export const rows = () => everyRow().filter((r) => !leaving(r));
/** The chat you're on. */
export const current = () => rows().find((r) => r === document.activeElement);
/** A request you can answer here: its Approve (or Deny) button. */
export const answerButton = (row: HTMLElement | undefined, allow: boolean) => row?.querySelector<HTMLButtonElement>(allow ? ".btn.solid" : ".btn.ghost") ?? null;

/** The ring around the chat you're on. It glides from one to the next. */
export function placeRing() {
  const row = current();
  const ring = document.querySelector<HTMLElement>(".panel-body .key-ring");
  const body = ring?.parentElement;
  if (!ring || !body) return;
  if (!row) return ring.classList.remove("on");
  const at = row.getBoundingClientRect(), from = body.getBoundingClientRect();
  const was = ring.classList.contains("on");
  ring.style.transform = `translate(${at.left - from.left}px, ${at.top - from.top}px)`;
  ring.style.width = `${at.width}px`;
  ring.style.height = `${at.height}px`;
  ring.classList.toggle("asked", row.classList.contains("pin"));
  ring.classList.add("on");
  // It appears in place, and glides only after that.
  if (!was) requestAnimationFrame(() => ring.classList.add("glide"));
}

let following = 0;
/** Keep the ring on its chat while the list moves under it. */
export function followRing(ms = 260) {
  cancelAnimationFrame(following);
  const end = performance.now() + ms;
  const step = () => {
    placeRing();
    if (performance.now() < end) following = requestAnimationFrame(step);
  };
  following = requestAnimationFrame(step);
}

/** Which of them to go to when the one at `at` leaves: the next still there, or else the one before. */
export function neighbour(gone: boolean[], at: number): number {
  for (let k = at + 1; k < gone.length; k++) if (!gone[k]) return k;
  for (let k = at - 1; k >= 0; k--) if (!gone[k]) return k;
  return -1;
}

/** A chat was cleared with a key: on to the one beside it. */
export function moveOnFrom(row: HTMLElement) {
  const all = everyRow();
  const k = neighbour(all.map((r) => r === row || leaving(r)), all.indexOf(row));
  if (k >= 0) select(all[k]);
  else placeRing();
  followRing();
}

/** This one stays (it's working, or needs you): it says so with a small shake. */
export function refuse(row: HTMLElement) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const at = (x: number) => ({ translate: `${x}px 0` });
  const how = { duration: 240, easing: "ease-out" };
  row.animate([at(0), at(-5), at(4), at(-2), at(0)], how);
  row.closest(".panel-body")?.querySelector(".key-ring")?.animate([at(0), at(-5), at(4), at(-2), at(0)], how);
}

export function select(row: HTMLElement | undefined) {
  // Not the browser's own scrolling into view: it would scroll the whole panel while it opens, and leave everything
  // sitting too high. Only a long list held to the screen scrolls, and only just enough to show the row.
  row?.focus({ preventScroll: true });
  if (row) reveal(row);
  placeRing();
}

/** A row out of sight in a list that scrolls comes into it, by the least. */
function reveal(row: HTMLElement) {
  const list = row.closest<HTMLElement>(".p-content");
  if (!list || list.scrollHeight <= list.clientHeight) return;
  const r = row.getBoundingClientRect();
  const l = list.getBoundingClientRect();
  if (r.top < l.top) list.scrollTop -= l.top - r.top;
  else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom;
}

/** To this chat, or the first one shown. */
export const selectChat = (id: string | undefined) => {
  const all = rows();
  select(all.find((r) => r.dataset.chat === id) ?? all.find((r) => r.classList.contains("pin")) ?? all[0]);
};

/** To the next chat (or the one before), round and round. */
export function move(by: 1 | -1) {
  const all = rows();
  const at = all.findIndex((r) => r === document.activeElement);
  if (all.length) select(all[(Math.max(0, at) + by + all.length) % all.length]);
}
