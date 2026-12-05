/**
 * The hub's view of the core: the live moment, the daily history and each
 * agent's connection. Loaded when the hub opens, kept current by the core's
 * events, and refreshed while the window is in view. The browser preview uses
 * demo data instead.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lookNow } from "../limitsCheck";
import { isTauri, type Change, type CoreSession, type Live } from "../live";
import { readPrefs } from "../prefs";
import { AGENT_ORDER, type AgentId } from "../types";
import { dateKey, daysAgo, Days, type History } from "./model";

/** Keep the old object when nothing changed, so the pages don't redraw (and restart animations) for nothing. */
const unchanged = <T,>(old: T, next: T) => (JSON.stringify(old) === JSON.stringify(next) ? old : next);

/** Codex runs a new hook only once you trust it, which is done in the Codex CLI: say exactly where. */
export const CODEX_TRUST = "One step left: in a terminal, run codex, type /hooks and trust Moonlet's hooks. Codex skips new hooks until you do.";

export interface AgentStatus {
  agent: AgentId;
  configPath: string;
  connected: boolean;
  partial: boolean;
  /** The hooks point at this copy of Moonlet. */
  current: boolean;
  statusLine: boolean;
  testedVersion: string;
  installedVersion: string | null;
  /** Already running when its hooks last changed, so it hasn't loaded them (Codex; agents.rs needs_restart). */
  needsRestart?: boolean;
  hooks: string[];
  command: string;
}

export interface Hub {
  live: Live;
  days: Days;
  unpriced: string[];
  /** Null until the first check finishes. */
  agents: AgentStatus[] | null;
  setAgent: (status: Omit<AgentStatus, "installedVersion">) => void;
}

const EMPTY_LIVE: Live = { sessions: [], limits: {}, tokensPerMinute: 0, pulse: [], tasksToday: 0, workingMsToday: 0, lastEvent: {}, hooksSeen: {}, recent: {} };
const LIVE_EVERY = 5_000;
const RECENT_EVERY = 30_000;
const AGENTS_EVERY = 60_000;

/** The browser preview's agents, as the core reports them (agents.rs). */
const DEMO_SETUP: Record<AgentId, Pick<AgentStatus, "configPath" | "testedVersion" | "hooks" | "command">> = {
  claude: { configPath: "~/.claude/settings.json", testedVersion: "2.1.329", hooks: ["SessionStart", "UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop", "SessionEnd"], command: `"moonlet.exe" hook claude` },
  codex: { configPath: "~/.codex/hooks.json", testedVersion: "0.166.0", hooks: ["SessionStart", "UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop", "Interrupt", "SessionEnd"], command: "moonlet.exe hook codex" },
  cursor: { configPath: "~/.cursor/hooks.json", testedVersion: "3.32.10", hooks: ["sessionStart", "beforeSubmitPrompt", "postToolUse", "afterAgentResponse", "stop", "sessionEnd"], command: "moonlet.exe hook cursor" },
};
// The welcome only ever shows with nothing connected, so its preview (?page=welcome) has every agent found but not connected.
const welcomePreview = typeof location !== "undefined" && new URLSearchParams(location.search).get("page") === "welcome";
const DEMO_AGENTS: AgentStatus[] = AGENT_ORDER.map((agent) => ({
  agent,
  ...DEMO_SETUP[agent],
  connected: !welcomePreview,
  partial: false,
  current: true,
  statusLine: agent === "claude",
  installedVersion: DEMO_SETUP[agent].testedVersion,
}));

export function useHub(): Hub {
  const [live, setLive] = useState<Live>(EMPTY_LIVE);
  const [history, setHistory] = useState<History>({ days: [], unpriced: [] });
  const [agents, setAgents] = useState<AgentStatus[] | null>(isTauri ? null : DEMO_AGENTS);
  const agentsAt = useRef(0);

  /** The last two weeks again (today keeps changing); older days don't. */
  const loadRecent = useCallback(async () => {
    const from = dateKey(daysAgo(14));
    const recent = await invoke<History>("history", { from });
    setHistory((h) => {
      const before = h.days.filter((d) => d.date >= from);
      if (JSON.stringify(before) === JSON.stringify(recent.days) && (!recent.unpriced.length || JSON.stringify(recent.unpriced) === JSON.stringify(h.unpriced))) return h;
      return { days: [...h.days.filter((d) => d.date < from), ...recent.days], unpriced: recent.unpriced.length ? recent.unpriced : h.unpriced };
    });
  }, []);

  const loadAgents = useCallback(async () => {
    agentsAt.current = Date.now();
    setAgents(await invoke<AgentStatus[]>("agent_status"));
  }, []);

  // The browser preview: half a year of demo history, loaded only there.
  useEffect(() => {
    if (isTauri) return;
    let tick = 0;
    void import("./data").then((demo) => {
      // ?resting: nothing running, for the resting moonlet. ?resting=finished: agents just finished, the rate fading.
      const resting = new URLSearchParams(location.search).get("resting");
      const load = () => {
        const live = demo.demoLive();
        const fading = [...Array<number>(32).fill(0), 1400, 2600, 1700, 907];
        setLive(resting === null ? live : { ...live, sessions: [], pulse: resting === "finished" ? fading : [], tokensPerMinute: resting === "finished" ? 907 : 0 });
      };
      load();
      setHistory(demo.demoHistory());
      // The live view refreshes like the app's does, so the pulse can be watched gliding.
      if (resting === null) tick = window.setInterval(load, LIVE_EVERY);
    });
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    const ignore = () => {};
    const loadLive = () => void invoke<Live>("live").then((l) => setLive((old) => unchanged(old, l)), ignore);
    loadLive();
    void invoke<History>("history").then(setHistory, ignore);
    void loadAgents().catch(ignore);

    const offs = [
      listen<Live>("moonlet:live", (e) => setLive((old) => unchanged(old, e.payload))),
      listen<{ change: Change; session: CoreSession }>("moonlet:session", ({ payload: { change, session } }) => {
        setLive((l) => ({ ...l, sessions: [...l.sessions.filter((s) => s.id !== session.id), session] }));
        if (change === "done") void loadRecent().catch(ignore);
      }),
      listen<string>("moonlet:removed", (e) => setLive((l) => ({ ...l, sessions: l.sessions.filter((s) => s.id !== e.payload) }))),
    ];
    // Tokens a minute fall back to zero when agents go quiet, so the live view keeps refreshing on its own.
    const tick = setInterval(() => !document.hidden && loadLive(), LIVE_EVERY);
    const slow = setInterval(() => !document.hidden && void loadRecent().catch(ignore), RECENT_EVERY);
    // Every agent's limits, fresh when you look (the core asks at most once a minute).
    const look = () => {
      if (isTauri) void invoke("refresh_codex_limits").catch(ignore);
      lookNow(readPrefs());
    };
    look();
    // Coming back to the hub: connections may have changed outside Moonlet.
    const onFocus = () => {
      if (Date.now() - agentsAt.current > AGENTS_EVERY) void loadAgents().catch(ignore);
      look();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      offs.forEach((off) => void off.then((f) => f()));
      clearInterval(tick);
      clearInterval(slow);
      window.removeEventListener("focus", onFocus);
    };
  }, [loadAgents, loadRecent]);

  const setAgent = useCallback((status: Omit<AgentStatus, "installedVersion">) => {
    setAgents((list) => list?.map((a) => (a.agent === status.agent ? { ...a, ...status } : a)) ?? null);
  }, []);

  const days = useMemo(() => new Days(history.days), [history.days]);
  return { live, days, unpriced: history.unpriced, agents, setAgent };
}
