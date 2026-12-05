import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import type { Prefs } from "./prefs";
import type { AgentId, Usage } from "./types";

/** What the check needs to know: the sessions on the orb, and what each agent last reported. */
export interface LimitsInput {
  sessions: { agent: AgentId; status?: string; since?: number }[];
  usage: Partial<Record<AgentId, Usage>>;
}

/**
 * Claude Code's plan limits in the background. Claude Code reports them only to its status line, which only the
 * terminal runs, so sessions in the Claude app leave Overview at "Not yet". The core asks Claude Code instead
 * (src-tauri/src/limits_check.rs): its own /usage, which is free. A Claude Code that can't answer that is asked with a
 * tiny Haiku request (a thousandth of a dollar at API prices, a sliver of your plan), never where it would cost money.
 */

/** Plans with limits to report. An API key (or no plan) never runs the check, so it never costs money. */
const SUBSCRIPTIONS = ["pro", "max5", "max20", "team", "team-premium"];
export const CHECK_EVERY_MS = 15 * 60_000;
const CHECKED_AT = "moonlet.claudeLimits.checkedAt";
/** A limit this low (%) is looked at this often, and with each prompt you send: a reset you make shows soon. */
export const LOW = 25;
export const LOW_EVERY_MS = 3 * 60_000;
const isLow = (live: LimitsInput) => [live.usage.claude?.fiveHour, live.usage.claude?.weekly].some((w) => w && w.leftPct <= LOW);

/** Whether to look again because a limit is low: only the free way. */
export const wantsLook = (live: LimitsInput, prefs: Prefs, now: number, lastAt: number) => prefs.claudeLimits && isLow(live) && live.sessions.some((s) => s.agent === "claude") && now - lastAt >= LOW_EVERY_MS;

/** You opened the panel or the hub: the core looks if its last look is a minute old. */
export const lookNow = (prefs: Prefs) => {
  if (prefs.claudeLimits && "__TAURI_INTERNALS__" in window) void invoke("refresh_claude_limits").catch(() => {});
};

/** Whether to ask Claude Code for its limits now. */
export function wantsCheck(live: LimitsInput, prefs: Prefs, now: number, lastAt: number): boolean {
  if (!prefs.claudeLimits) return false;
  // A subscription you set, or limits Claude Code reported before (only subscriptions have them).
  const reported = live.usage.claude;
  const subscribed = SUBSCRIPTIONS.includes(prefs.plans.claude ?? "") || !!(reported?.fiveHour || reported?.weekly);
  // While Claude Code has a session: that's when the numbers move, and when you'd look.
  const active = live.sessions.some((s) => s.agent === "claude");
  return subscribed && active && now - lastAt >= CHECK_EVERY_MS;
}

/** Runs in the orb, which is always there: looks once a minute, asks at most every 15. */
export function useClaudeLimits(live: LimitsInput, prefs: Prefs) {
  const state = useRef({ live, prefs });
  state.current = { live, prefs };
  useEffect(() => {
    // Only the app can ask (live.ts's isTauri, inline so this module loads anywhere, tests included).
    if (!("__TAURI_INTERNALS__" in window)) return;
    let looked = 0;
    const tick = () => {
      const now = Date.now();
      const { live, prefs } = state.current;
      if (wantsCheck(live, prefs, now, Number(localStorage.getItem(CHECKED_AT)) || 0)) {
        localStorage.setItem(CHECKED_AT, String(now));
        looked = now;
        void invoke("check_claude_limits").catch(() => {});
      } else if (wantsLook(live, prefs, now, looked)) {
        looked = now;
        lookNow(prefs);
      }
    };
    const first = setTimeout(tick, 5_000);
    const t = setInterval(tick, 60_000);
    return () => (clearTimeout(first), clearInterval(t));
  }, []);
  // You sent a prompt with a limit low: you may just have reset it.
  const prompts = live.sessions.filter((s) => s.agent === "claude" && s.status === "working").map((s) => s.since ?? 0);
  const newest = Math.max(0, ...prompts);
  useEffect(() => {
    if (newest && isLow(state.current.live)) lookNow(state.current.prefs);
  }, [newest]);
}
