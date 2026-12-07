/**
 * Moonlet Wrapped: your year with your agents, as the core reads it from the agents' own logs on this computer
 * (src-tauri/src/wrapped.rs, docs/plans/2026-12-05-wrapped-design.md). It opens on 7 December at 10:30, your computer's time, stays at the top of
 * Overview until 15 January, and then waits in History until the next one.
 */
import { invoke } from "@tauri-apps/api/core";
import type { AgentId } from "../../types";

export interface Words {
  prompts: number;
  /** Words in what you typed, pastes and code left out. */
  typed: number;
  please: number;
  thanks: number;
  sorry: number;
  wtf: number;
  why: number;
  fix: number;
}

type ByAgent<T> = Partial<Record<AgentId, T>>;

export interface YearDay {
  date: string;
  ms: ByAgent<number>;
  prompts: ByAgent<number>;
  tokens: ByAgent<number>;
  output: ByAgent<number>;
  cost: ByAgent<number>;
  /** Every agent's time, by hour of the day. */
  hourMs: number[];
  maxParallel: number;
  /** Some of the day's time is estimated from its prompts. */
  estimated: boolean;
  /** The day's projects, most time first. */
  projects: string[];
}

export interface YearProject {
  name: string;
  agent: AgentId;
  ms: number;
  prompts: number;
  days: number;
}

export interface YearModel {
  model: string;
  agent: AgentId;
  tokens: number;
  output: number;
  cost: number;
}

export interface YearSource {
  agent: string;
  kind: "chats" | "prompts" | "stats" | "sessions" | "database" | "totals" | "moonlet";
  from: string;
  to: string;
}

export interface Year {
  year: number;
  /** The last day counted. */
  to: string;
  /** Your first session with any agent ever, as far as this computer knows. */
  firstEver: string | null;
  /** An agent recorded that date (it isn't just the oldest log still here). */
  firstSure: boolean;
  firstAgent: AgentId | null;
  projectCount: number;
  days: YearDay[];
  /** The top ten. */
  projects: YearProject[];
  models: YearModel[];
  words: Words;
  /** Short prompts you sent again and again, most first ("continue", "commit and push"). */
  goTos: { text: string; count: number }[];
  sources: YearSource[];
  moonletSince: string | null;
  approvals: number;
  approvalMs: number;
  fastestApprovalMs: number;
  longest: { ms: number; date: string; project: string; agent: string } | null;
  unpriced: string[];
}

/** In the desktop app (asked when needed, so tests without a window can load this). */
const inApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The first year there is a Wrapped for. */
const FIRST_YEAR = 2026;

/** Today; in a development build, the day `moonlet.dev.today` (or `?today=`) names, to try 7 December early. */
export function today(): Date {
  const fake = import.meta.env.DEV && typeof localStorage !== "undefined" ? (localStorage.getItem("moonlet.dev.today") ?? new URLSearchParams(location.search).get("today")) : null;
  const d = fake ? new Date(`${fake}T12:00:00`) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export interface Season {
  /** The year it's about. */
  year: number;
  /** 7 December at 10:30 to 15 January: at the top of Overview, and it can open by itself once. */
  open: boolean;
  /** There's one to watch (from the first 7 December on). */
  ready: boolean;
}

/** It opens on 7 December at 10:30, by the clock of the computer it runs on. */
const OPENS_DAY = 7;
const OPENS_MINUTE = 10 * 60 + 30;

export function season(now = today()): Season {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const opened = m === 11 && (d > OPENS_DAY || (d === OPENS_DAY && now.getHours() * 60 + now.getMinutes() >= OPENS_MINUTE));
  const year = opened ? y : y - 1;
  return { year, open: opened || (m === 0 && d <= 15), ready: year >= FIRST_YEAR || !inApp() };
}

/** Set while a new install's welcome and tour are on screen (refreshed each minute), so the recap waits for them. */
export const ONBOARDING_KEY = "moonlet.onboarding";
/** A welcome left open or closed mid-way stops holding the recap after a few minutes. */
export const onboarding = (now = Date.now()) => now - Number(localStorage.getItem(ONBOARDING_KEY) ?? 0) < 3 * 60_000;

/** Watched (opened past its title card), so it doesn't open by itself again. */
export const seenKey = (year: number) => `moonlet.wrapped.${year}.seen`;
/** The orb's card went out. */
export const announcedKey = (year: number) => `moonlet.wrapped.${year}.announced`;

/** The year from the core; the browser preview makes one up. */
/** A year with fewer working days than this gets no moment of its own: it waits on Overview instead. */
export const ENOUGH_DAYS = 3;

export async function loadYear(year: number): Promise<Year> {
  if (inApp()) return invoke<Year>("wrapped", { year });
  // Development only: a real year the core printed (`moonlet wrapped`), to see real numbers in the preview.
  const real = import.meta.env.DEV ? localStorage.getItem("moonlet.dev.year") : null;
  if (real) return JSON.parse(real) as Year;
  const { demoYear } = await import("./demo");
  return demoYear(year);
}
