/**
 * Preferences shared by the orb and the hub. Both windows load the same page
 * origin, so they share localStorage: a change in one fires a `storage` event
 * in the other, and the orb updates live while you click around Settings.
 */
import { useEffect, useState } from "react";
import type { ThemePref } from "./theme";

export type Corner = "tl" | "tr" | "bl" | "br";
export type Sound = "glass" | "chime" | "orbit" | "off";

/**
 * What you pay each month, for the plan value tile: id, name, dollars a month, and a note when the price needs
 * one (a seat). "" = not set yet. Ids are kept when a plan is renamed, so a choice you made still holds: Claude's
 * Max 5x and Max 20x are now Max and Ultra. Codex reports its $100 Pro as "prolite". Checked on each agent's
 * pricing page, 30 November 2026; free plans are left out (Claude's has no Claude Code, and $0 gives no value to show).
 */
export const PLANS: Record<string, [string, string, number, string?][]> = {
  claude: [
    ["pro", "Pro", 20],
    ["max5", "Max", 100],
    ["max20", "Ultra", 200],
    ["team", "Team", 25, "$25 a seat a month"],
    ["team-premium", "Team, premium seat", 125, "$125 a seat a month"],
    ["api", "Pay as you go", 0],
  ],
  codex: [
    ["go", "Go", 8],
    ["plus", "Plus", 20],
    ["prolite", "Pro", 100],
    ["pro", "Pro", 200],
    ["promax", "Pro", 500],
    ["business", "Business", 25, "$25 a seat a month"],
    ["business-premium", "Business, premium seat", 125, "$125 a seat a month"],
    ["api", "Pay as you go", 0],
  ],
  cursor: [
    ["plus", "Plus", 8],
    ["premium", "Premium", 30],
    ["super", "Super", 100],
    ["ultra", "Ultra", 200],
    ["teams", "Teams", 30, "From $30 a seat a month"],
  ],
};

export interface Prefs {
  theme: ThemePref;
  corner: Corner;
  cards: boolean;
  cardSeconds: number;
  waitForAnswer: boolean;
  summaries: boolean;
  sound: Sound;
  quietFrom: number;
  quietTo: number;
  /** Quiet while a full-screen app, a game or a presentation is in front. */
  quietFullscreen: boolean;
  alwaysOnTop: boolean;
  snap: boolean;
  usageArcs: boolean;
  dimIdle: boolean;
  /** Download the public model price lists once a day. */
  updatePrices: boolean;
  /** Per agent ("claude", "codex"). */
  approve: Record<string, boolean>;
  showOnOrb: Record<string, boolean>;
  notifyDone: Record<string, boolean>;
  plans: Record<string, string>;
  /** Notifications paused until this time (ms). 0 = not paused, -1 = until resumed. */
  pausedUntil: number;
  /** At most one nudge a day and a Monday recap (src/nudges.ts). */
  nudges: boolean;
  /** A moment with the day's first finished task (src/streak.ts). */
  streakMoments: boolean;
  /** Your moonlets' trail: one you've earned, or "latest" for the newest. */
  trail: string;
  /** While Moonlet can reach you, connected agents and their apps stop sending their own notifications (quiet.rs). */
  quietAgents: boolean;
  /** Look for a new Moonlet once a day (src/updates.ts). */
  checkUpdates: boolean;
  /** On battery, step the orbits 30 times a second instead of every refresh (src/motion.ts). */
  batterySaver: boolean;
  /** Ask Claude Code for its plan limits while it works, on a subscription (src/limitsCheck.ts). */
  claudeLimits: boolean;
  /** The letter for each thing you can do to a chat in the panel, pressed with Alt (key codes, "KeyA"). */
  panelKeys: Record<PanelAction, string>;
}

export type PanelAction = "approve" | "deny" | "clear" | "back";
export const PANEL_KEYS: Record<PanelAction, string> = { approve: "KeyA", deny: "KeyD", clear: "KeyX", back: "KeyU" };

const DEFAULTS: Prefs = {
  theme: "system",
  corner: "tr",
  cards: true,
  cardSeconds: 6,
  waitForAnswer: true,
  summaries: true,
  sound: "glass",
  quietFrom: 22,
  quietTo: 8,
  quietFullscreen: true,
  alwaysOnTop: true,
  snap: true,
  usageArcs: true,
  dimIdle: true,
  updatePrices: true,
  approve: { claude: false, codex: false },
  showOnOrb: { claude: true, codex: true, cursor: true },
  notifyDone: { claude: true, codex: true, cursor: true },
  plans: { claude: "", codex: "", cursor: "" },
  pausedUntil: 0,
  nudges: true,
  streakMoments: true,
  trail: "latest",
  quietAgents: false,
  checkUpdates: true,
  batterySaver: true,
  claudeLimits: true,
  panelKeys: PANEL_KEYS,
};

/** Values a setting may take, where it's a choice. */
const CHOICES: Partial<Record<keyof Prefs, readonly unknown[]>> = {
  theme: ["system", "dark", "light"],
  corner: ["tl", "tr", "bl", "br"],
  sound: ["glass", "chime", "orbit", "off"],
};

/** Monthly price of the plan you picked for an agent, or undefined. */
export function planPrice(p: Prefs, agent: string): number | undefined {
  return PLANS[agent]?.find(([id]) => id === p.plans[agent])?.[2];
}

const KEY = "moonlet.prefs";
const CHANGED = "moonlet-prefs";

/**
 * Saved settings, checked against the defaults: unknown keys (from older versions) are
 * dropped and a value of the wrong kind falls back to its default.
 */
export function readPrefs(): Prefs {
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    // Unreadable: start from the defaults.
  }
  const out = { ...DEFAULTS } as Record<keyof Prefs, unknown>;
  for (const key of Object.keys(DEFAULTS) as (keyof Prefs)[]) {
    const value = saved[key];
    const fallback = DEFAULTS[key];
    if (value === undefined || typeof value !== typeof fallback || (CHOICES[key] && !CHOICES[key]!.includes(value))) continue;
    out[key] = typeof fallback === "object" ? { ...fallback, ...(value as object) } : value;
  }
  return out as Prefs;
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  localStorage.setItem(KEY, JSON.stringify({ ...readPrefs(), [key]: value }));
  window.dispatchEvent(new Event(CHANGED)); // `storage` only fires in the other windows
}

/** Set one agent's entry in a per-agent map. */
export function setAgentPref<K extends "approve" | "showOnOrb" | "notifyDone" | "plans">(key: K, agent: string, on: Prefs[K][string]) {
  setPref(key, { ...readPrefs()[key], [agent]: on });
}

export function usePrefs(): Prefs {
  const [prefs, setPrefs] = useState(readPrefs);
  useEffect(() => {
    // Only a real change makes a new object, so nothing downstream redraws for nothing.
    const update = () => setPrefs((old) => {
      const next = readPrefs();
      return JSON.stringify(next) === JSON.stringify(old) ? old : next;
    });
    window.addEventListener("storage", update);
    window.addEventListener(CHANGED, update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener(CHANGED, update);
    };
  }, []);
  return prefs;
}

export const isPaused = (p: Prefs, now = Date.now()) => p.pausedUntil === -1 || p.pausedUntil > now;

/** Quiet hours wrap past midnight (22:00 to 08:00). */
export function inQuietHours(p: Prefs, at = new Date()) {
  const h = at.getHours() + at.getMinutes() / 60;
  return p.quietFrom > p.quietTo ? h >= p.quietFrom || h < p.quietTo : h >= p.quietFrom && h < p.quietTo;
}

/** The sound to play right now: yours, or none while paused or in quiet hours. */
export const soundNow = (p: Prefs, at = new Date()): Sound => (isPaused(p, at.getTime()) || inQuietHours(p, at) ? "off" : p.sound);

/** From the tray or the orb's menu: "30", "60", "morning", "off" or "resume". */
export function pauseNotifications(how: string) {
  const now = Date.now();
  if (how === "resume") return setPref("pausedUntil", 0);
  if (how === "off") return setPref("pausedUntil", -1);
  if (how === "morning") {
    // The next 8 o'clock: today's if it's still ahead (pausing at 2am), otherwise tomorrow's.
    const t = new Date();
    if (t.getHours() >= 8) t.setDate(t.getDate() + 1);
    t.setHours(8, 0, 0, 0);
    return setPref("pausedUntil", t.getTime());
  }
  const minutes = Number(how);
  if (minutes > 0) setPref("pausedUntil", now + minutes * 60_000);
}
