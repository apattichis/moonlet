import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Menu, MenuItem, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu";
import { animate, AnimatePresence, motion, useMotionValue } from "motion/react";
import { type MouseEvent as ReactMouseEvent, type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { NoticeStack, STACK_OFFSET, stackHeight, type ExitMode } from "./components/NoticeStack";
import { Orb } from "./components/Orb";
import { Panel } from "./components/Panel";
import { SETTLE_MS, StreakPill } from "./components/StreakPill";
import { trailColors } from "./components/Trail";
import { dragWindow, fitWindow, GLIDE_MS, initDesktop, moveToCorner, PAD, panelRoom, reanchor, setHitRects, settleAfterDrag } from "./desktop";
import { corner, dockFromRect, EDGE, ORB_SIZE, type Dock, type Side } from "./dock";
import { chatName, labelParts } from "./format";
import { ambient, breathing, LOW_POWER_FPS, ripple, swelling, turning } from "./motion";
import { useNow, useOnBattery, useResolvedTheme } from "./hooks";
import { codeOf } from "./hub/keys";
import { answerButton, answeredIn, current, firstChat, followRing, type Hold, letGo, move, moveOnFrom, NO_HOLD, placeRing, QUICK_MS, refuse, rows, SEEN_MS, selectChat, tapped } from "./keyboard";
import { followCore, isTauri, refreshPrices, toSession, usageOf, type CoreSession, type Live } from "./live";
import { inQuietHours, isPaused, pauseNotifications, readPrefs, setPref, usePrefs, type Corner, type Prefs } from "./prefs";
import { warmMascot } from "./mascot";
import { STREAK_FROM, untilMidnight, useNudges } from "./nudges";
import { useWrappedMoment } from "./wrappedMoment";
import { useAutoUpdate } from "./updates";
import { lookNow, useClaudeLimits } from "./limitsCheck";
import { endedOn, questionFor } from "./asks";
import { bloom, form, reducedMotion, warmDust } from "./moondust";
import { chime } from "./sound";
import { wearing } from "./streak";
import { useStreak } from "./useStreak";
import { EMPTY, reducer } from "./store";
import { STATUS, spring, type ThemeName, type ThemePref } from "./theme";
import { AGENT_ORDER, type AgentId, type Notice, type Session, type Usage } from "./types";

const toCorner = (s: Side): Corner => `${s.v === "top" ? "t" : "b"}${s.h === "right" ? "r" : "l"}` as Corner;
const toSide = (c: Corner): Side => ({ h: c[1] === "r" ? "right" : "left", v: c[0] === "b" ? "bottom" : "top" });
const nextFrame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 16))));
const NO_USAGE: Record<AgentId, Usage> = { claude: {}, codex: {}, cursor: {} };
const PRICE_CHECK_MS = 3 * 3_600_000;

type Demo = typeof import("./demo");

/** `summaries` off (Settings): a finished card says so without repeating what the agent wrote. */
const noticeFor = (s: CoreSession, kind: Notice["kind"], summaries: boolean): Notice => ({
  // One card per status change or new request, so an update to the same one never chimes twice.
  id: `${s.id}-${s.since}-${s.requestId}`,
  sessionId: s.id,
  agent: s.agent,
  kind,
  // A title can say what the chat is about, so it stays off the card with summaries off.
  project: summaries ? chatName(s) : s.project,
  text: kind === "done" && !summaries ? "Finished" : s.summary,
  request: s.request ?? undefined,
  ranMs: s.ranMs ?? undefined,
  at: s.since,
  canAnswer: s.canAnswer,
  requestId: s.requestId || undefined,
  ask: s.ask ?? undefined,
  options: s.options.length ? s.options : undefined,
  question: endedOn(s) ? questionFor(s.question, kind !== "done" || summaries) : undefined,
});

/** Cards wait on the orb's badge while notifications are paused or a full-screen app is in front. */
const quietNow = async (p: Prefs) => isPaused(p) || (p.quietFullscreen && (await invoke<boolean>("busy").catch(() => false)));

const PANEL_W = 352;
/** The open panel extends this far around the orb. */
const PANEL_INSET = 8;
/** Desktop window size (logical px): room for the panel plus its shadow. */
const WINDOW_W = PAD - PANEL_INSET + PANEL_W + 32;
const WINDOW_H = 680;
const glide = { type: "spring", stiffness: 380, damping: 34 } as const;

export default function App() {
  // The desktop starts empty and fills from the core; the browser preview plays a demo.
  const [state, dispatch] = useReducer(reducer, EMPTY);
  const [open, setOpen] = useState(false);
  /** The panel was opened, or is being used, by keyboard: a chat in it is selected. */
  const [keyed, setKeyed] = useState(false);
  const [orbHover, setOrbHover] = useState(false);
  const [stackHover, setStackHover] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [reanchoring, setReanchoring] = useState(false);
  const [exitMode, setExitMode] = useState<ExitMode>("fold");
  const [panelH, setPanelH] = useState(240);
  // How tall the panel may be, to the edge of the screen, where it opens (desktop.ts `panelRoom`).
  const [panelRoomPx, setPanelRoomPx] = useState(Number.POSITIVE_INFINITY);
  // Theme, sound and cards come from the preferences shared with the hub, so Settings changes show here live.
  const prefs = usePrefs();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const themePref = prefs.theme;
  const setThemePref = useCallback((v: ThemePref) => setPref("theme", v), []);
  const [wallpaper, setWallpaper] = useState<ThemeName>("dark");
  const paused = isPaused(prefs);
  const soundOn = prefs.sound !== "off" && !paused && !inQuietHours(prefs);
  const [demoRun, setDemoRun] = useState(0);
  const [dock, setDock] = useState<Dock>({ h: "right", v: "top", dh: EDGE, dv: EDGE });
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const [ready, setReady] = useState(!isTauri);
  const theme = useResolvedTheme(themePref);
  // Agents turned off in Settings > Agents stay off the orb (the hub still counts them).
  const shown = prefs.showOnOrb;
  const sessions = useMemo(() => state.sessions.filter((s) => shown[s.agent] !== false), [state.sessions, shown]);
  const notices = useMemo(() => state.notices.filter((n) => n.kind === "nudge" || shown[n.agent] !== false), [state.notices, shown]);
  // At most one quiet nudge a day, a Monday recap and news of a new medal (src/nudges.ts).
  useNudges(dispatch, { sessions: state.sessions, notices: state.notices, usage: state.usage, doneToday: state.doneToday, agentMsToday: state.agentMsToday });
  useWrappedMoment(dispatch, state.sessions);
  useAutoUpdate(dispatch);
  // A moment with the day's first finished task, and the trail the orb's moonlets wear (src/streak.ts).
  const { ledger: streak, moment, hold: holdMoment, dismiss: endMoment, refresh: refreshStreak, countsToday } = useStreak({ doneToday: state.doneToday, busy: open || dragging || reanchoring });
  const trail = wearing(prefs.trail, streak.longest);
  // Claude Code's plan limits, for sessions outside a terminal (the Claude app never reports them).
  useClaudeLimits({ sessions: state.sessions, usage: state.usage }, prefs);
  // "Only Moonlet notifies you": the core silences connected agents while Moonlet can reach you. With cards off
  // it can't, so the agents keep their own. Said at start too, which also gives back anything a crash left off.
  const quiet = prefs.quietAgents && prefs.cards;
  useEffect(() => {
    if (isTauri) void invoke("set_quiet_agents", { on: quiet }).catch(() => {});
  }, [quiet]);
  // Opening the panel: every agent's limits, fresh (a reset you made shows up here; the core asks at most once a minute).
  useEffect(() => {
    if (!open) return;
    if (isTauri) void invoke("refresh_codex_limits").catch(() => {});
    lookNow(prefsRef.current);
  }, [open]);
  useEffect(warmMascot, []);
  const anyWaiting = sessions.some((s) => s.status === "needs-you");
  // Times show in minutes, and only on cards and the open panel: the clock ticks only while one is up.
  const now = useNow(open || notices.length > 0 ? 30_000 : null);
  // In the evening, a streak that today hasn't kept yet (a minute of agent work or a finished task keeps it) says so in
  // the panel, with the time left. Opening the panel reads the streak again, so the warning is always true.
  const evening = open && new Date(now).getHours() >= STREAK_FROM;
  const keptToday = state.doneToday > 0 || state.agentMsToday >= 60_000;
  const risk = evening && !keptToday && streak.current >= 2 ? { day: streak.current, left: untilMidnight(now) } : undefined;
  useEffect(() => {
    if (evening && !keptToday) refreshStreak();
  }, [evening, keptToday, refreshStreak]);
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const dragged = useRef(false);
  const grab = useRef<{ px: number; py: number; ox: number; oy: number; minX: number; maxX: number; minY: number; maxY: number; moved: boolean } | null>(null);
  const orbRef = useRef<HTMLButtonElement>(null);

  // The browser preview's demo is loaded only there, so it never ships in the desktop app's startup path.
  const [demo, setDemo] = useState<Demo | null>(null);
  const [demoOn, setDemoOn] = useState(!isTauri);
  useEffect(() => {
    if (isTauri) return;
    void import("./demo").then((d) => {
      dispatch({ type: "reset", state: d.demoState() });
      setDemo(d);
    });
  }, []);
  useEffect(() => (demo && demoOn ? demo.runDemo(dispatch) : undefined), [demo, demoRun, demoOn]);

  // A pause ends on its own: wake up then, without a clock ticking all day.
  const [, wake] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const left = prefs.pausedUntil - Date.now();
    if (left <= 0) return;
    const t = setTimeout(wake, Math.min(left + 50, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [prefs.pausedUntil]);

  // Desktop: the core is the truth. Load what it knows now, then follow its events.
  useEffect(() => {
    if (!isTauri) return;
    return followCore({
      live: (l) => {
        dispatch({ type: "sync", sessions: l.sessions.map(toSession) });
        // Shown in minutes: rounding keeps the orb from redrawing on every tick while agents work.
        dispatch({ type: "today", tasks: l.tasksToday, ms: Math.floor(l.workingMsToday / 60_000) * 60_000 });
        const usage = usageOf(l.limits, l.recent);
        for (const agent of AGENT_ORDER) dispatch({ type: "usage", agent, usage: usage[agent] });
      },
      session: (change, s) => {
        dispatch({ type: "upsert", session: toSession(s) });
        const p = prefsRef.current;
        if (p.showOnOrb[s.agent] === false) return;
        const kind = change === "needs-you" ? "approval" : change === "done" && p.notifyDone[s.agent] !== false ? "done" : null;
        // The day's count right away: the core's next word on it can be a while when nothing else works.
        if (change === "done") void invoke<Live>("live").then((l) => dispatch({ type: "today", tasks: l.tasksToday, ms: Math.floor(l.workingMsToday / 60_000) * 60_000 }), () => {});
        if (kind) void quietNow(p).then((quiet) => dispatch({ type: "notify", notice: noticeFor(s, kind, p.summaries), quiet }));
      },
      removed: (id) => dispatch({ type: "remove", id }),
    });
  }, []);

  // The core holds a request for an answer here only while you'd see it: approvals on, the agent shown, not paused.
  const holdClaude = !!prefs.approve.claude && shown.claude !== false && !paused;
  const holdCodex = !!prefs.approve.codex && shown.codex !== false && !paused;
  useEffect(() => {
    if (isTauri) void invoke("set_approvals", { claude: holdClaude, codex: holdCodex });
  }, [holdClaude, holdCodex]);

  useEffect(() => {
    if (isTauri) void invoke("set_always_on_top", { on: prefs.alwaysOnTop });
  }, [prefs.alwaysOnTop]);

  // Model prices: the core uses its built-in list until a fresher one arrives.
  useEffect(() => {
    if (!isTauri || !prefs.updatePrices) return;
    void refreshPrices();
    const t = setInterval(() => void refreshPrices(), PRICE_CHECK_MS);
    return () => clearInterval(t);
  }, [prefs.updatePrices]);

  // An orbit for each agent you're using right now (minus any hidden in Settings): it appears with the agent's first session and goes when its
  // last finished one does (15 minutes after it's done, sessions.rs). Connected but unused agents stay off the orb.
  const orbitAgents = AGENT_ORDER.filter((a) => shown[a] !== false && sessions.some((s) => s.agent === a));

  // First launch with no agent connected: open the hub's welcome page, once.
  useEffect(() => {
    if (!isTauri || localStorage.getItem("moonlet.welcomed")) return;
    void invoke<{ connected: boolean }[]>("agent_status").then((agents) => {
      localStorage.setItem("moonlet.welcomed", "1");
      if (!agents.some((a) => a.connected)) void invoke("open_hub", { page: "welcome" });
    });
  }, []);

  // Pausing folds whatever is showing into the badge.
  useEffect(() => {
    if (paused) dispatch({ type: "fold" });
  }, [paused]);

  // Development only: lets layout checks put the widget into any state directly.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __moonlet: object }).__moonlet = { setDock, setOpen, setThemePref, dispatch, setDemoRun, setDemoOn };
  }, []);
  useEffect(() => {
    if (!isTauri) return;
    document.body.classList.add("desktop");
    const r = orbRef.current?.getBoundingClientRect();
    if (r) void initDesktop(r).then(() => setReady(true));
  }, []);

  /** Move the orb to a corner of the screen, behind the same quick fade as switching sides after a drag. */
  const moveTo = useCallback(async (side: Side) => {
    if (!isTauri) return setDock((d) => ({ ...d, ...side }));
    setOpen(false);
    setReanchoring(true);
    try {
      await new Promise((ok) => setTimeout(ok, 80));
      await moveToCorner(side);
      setDock((d) => ({ ...d, ...side }));
      await nextFrame();
    } finally {
      // Whatever happens, the orb never stays faded out.
      setReanchoring(false);
    }
  }, []);

  // The corner in Settings (or the orb's menu) is where the orb lives; changing it moves the orb there.
  useEffect(() => {
    if (!ready) return;
    const side = toSide(prefs.corner);
    if (side.h !== dockRef.current.h || side.v !== dockRef.current.v) void moveTo(side);
  }, [prefs.corner, ready, moveTo]);

  // The tray's "Pause notifications" menu and the global shortcut.
  useEffect(() => {
    if (!isTauri) return;
    const offs = [
      listen<string>("moonlet:pause", (e) => pauseNotifications(e.payload)),
      listen("moonlet:key", () => keys.current.tap()),
      listen("moonlet:key-up", () => keys.current.up()),
      // Settings > Send a test card.
      listen("moonlet:test-card", () => {
        const at = Date.now();
        dispatch({
          type: "notify",
          notice: { id: `test-${at}`, sessionId: `test-${at}`, agent: "claude", kind: "done", project: "moonlet", text: "This is how a finished task looks", ranMs: 4 * 60_000, at, preview: true },
        });
      }),
    ];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (!isTauri) document.body.dataset.wallpaper = wallpaper;
  }, [wallpaper]);

  // A soft chime for each new card.
  const newest = notices[0];
  useEffect(() => {
    // Nudges arrive without a sound: only your agents get to chime.
    if (soundOn && newest && newest.kind !== "nudge") chime(newest.kind, prefs.sound);
    // Only when a new card arrives, not when sound is toggled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest?.id]);

  // Cards fold back into the orb after a few seconds (set in Settings), unless you're hovering them.
  // Requests that can be answered here, and questions a turn ended on, can be set to wait until you do.
  const holdForAnswer = prefs.waitForAnswer && notices.some((n) => n.question || (n.kind === "approval" && n.canAnswer !== false));
  const foldMs = holdForAnswer ? undefined : prefs.cardSeconds * 1000;
  // The timer restarts when the cards themselves change, not when something unrelated re-renders.
  const cardIds = notices.map((n) => n.id).join();
  useEffect(() => {
    if (open || stackHover || dragging || !foldMs || !cardIds) return;
    const t = setTimeout(() => {
      setExitMode("fold");
      dispatch({ type: "fold" });
    }, foldMs);
    return () => clearTimeout(t);
  }, [cardIds, open, stackHover, dragging, foldMs]);

  /** The chats you cleared, the last one last; how often you took each back; and the one to go to when it's back. */
  const putAway = useRef<Session[]>([]);
  const [backs, setBacks] = useState<Record<string, number>>({});
  const wanted = useRef("");
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  /** You pulled a chat away. The core goes first, so a refresh on its way can't bring it back for a blink. */
  const clearChat = useCallback((id: string) => {
    const was = sessionsRef.current.find((s) => s.id === id);
    if (was) putAway.current = [...putAway.current, was].slice(-20);
    const done = () => dispatch({ type: "clear", id });
    if (isTauri) void invoke<boolean>("clear_session", { id }).then((ok) => ok && done(), () => {});
    else done();
  }, []);

  /** Alt+U: the last one you cleared comes back as it was. (Not Alt+Z: NVIDIA's and AMD's overlays have that.) One that has come back by itself, or ended, is passed over. */
  const takeBack = useCallback(async () => {
    for (let was = putAway.current.pop(); was; was = putAway.current.pop()) {
      const { id } = was;
      if (sessionsRef.current.some((s) => s.id === id)) continue;
      setBacks((b) => ({ ...b, [id]: (b[id] ?? 0) + 1 }));
      wanted.current = id;
      if (!isTauri) return dispatch({ type: "upsert", session: was });
      if (await invoke<boolean>("unclear_session", { id }).catch(() => false)) return;
      wanted.current = "";
    }
  }, []);

  // What the orb shows, for Moonlet's own log: ids and kinds, never a word of yours.
  const id8 = (n: Notice) => `${n.sessionId.replace(/[^a-z0-9]/gi, "").slice(0, 8)}:${n.kind}${n.question ? "?" : ""}`;
  const orbShows = `cards ${state.notices.map(id8).join(",") || "none"}; check ${state.unseen.map(id8).join(",") || "none"}${open ? "; panel open" : ""}`;
  useEffect(() => {
    if (isTauri) void invoke("note_orb", { line: orbShows }).catch(() => {});
  }, [orbShows]);

  // Opening the panel counts as having seen everything.
  useEffect(() => {
    if (open && (state.notices.length || state.unseen.length)) {
      setExitMode("fold");
      dispatch({ type: "seen" });
    }
  }, [open, state.notices.length, state.unseen.length]);

  // Moonlet by keyboard (src/keyboard.ts).
  const hold = useRef(NO_HOLD);
  /** When the selected chat, or what it asks, came up: a key never answers something you haven't seen. */
  const seen = useRef({ what: "", at: 0 });
  /** The panel opens once a tap turns out not to be a quick one. */
  const soon = useRef(0);
  /** Taps made, and Alt let go, before the panel had drawn. */
  const early = useRef<{ moves: number; gone: Hold | null }>({ moves: 0, gone: null });
  /** When you opened each chat from here. */
  const went = useRef<Record<string, number>>({});
  const forget = () => {
    clearTimeout(soon.current);
    soon.current = 0;
    early.current = { moves: 0, gone: null };
    hold.current = NO_HOLD;
  };
  const shut = (back: boolean) => {
    forget();
    setOpen(false);
    if (back && isTauri) void invoke("go_back").catch(() => {});
  };
  /** You let go of Alt, with the panel there. */
  const finish = (h: Hold) => {
    const then = letGo(h);
    if (then === "nothing") return;
    const row = then === "open" ? current() : undefined;
    row?.click();
    shut(!row);
  };
  const keys = useRef({ tap: () => {}, up: () => {}, down: (_: KeyboardEvent) => {} });
  keys.current = {
    /** The shortcut: opens the panel, or moves on. */
    tap: () => {
      hold.current = tapped(hold.current);
      // While nothing shows yet, so the first key you press in there has its dust.
      warmDust();
      if (open) {
        setKeyed(true);
        if (current()) move(1);
        else selectChat(firstChat(sessions, went.current));
        return;
      }
      const show = () => {
        soon.current = 0;
        setKeyed(true);
        setOpen(true);
      };
      if (hold.current.taps === 1) {
        soon.current = window.setTimeout(show, QUICK_MS);
        return;
      }
      // Tapped again before it opened: it opens now, that much further on.
      early.current.moves += 1;
      clearTimeout(soon.current);
      show();
    },
    /** You let go of its Alt. */
    up: () => {
      const h = hold.current;
      hold.current = NO_HOLD;
      if (soon.current) {
        // A quick tap: straight there.
        const id = firstChat(sessions, went.current);
        forget();
        if (id) openProject(id);
        else if (isTauri) void invoke("go_back").catch(() => {});
      } else if (open) {
        if (keyed) finish(h);
      } else if (h.taps) early.current.gone = h;
    },
    down: (e) => {
      if (!open) return;
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
      const go = (by: 1 | -1) => {
        e.preventDefault();
        setKeyed(true);
        // You moved on from what you answered or cleared: letting go opens this one.
        hold.current = { ...hold.current, answered: false };
        if (current()) move(by);
        else selectChat(firstChat(sessions, went.current));
      };
      if (e.key === "Escape") return shut(keyed);
      // With Alt still down too.
      if (!e.ctrlKey && !e.metaKey && e.code === "ArrowDown") return go(1);
      if (!e.ctrlKey && !e.metaKey && e.code === "ArrowUp") return go(-1);
      // The chat itself opens on these (Clearable.tsx).
      if (plain && (e.key === "Enter" || e.key === " ") && e.target === current()) return shut(false);
      if (plain && e.code === shortcut.at(-1)) return go(e.shiftKey ? -1 : 1);
      // A chat cleared with a key (Clearable.tsx has done it by now): on to the next one.
      if (plain && (e.key === "Delete" || e.key === "Backspace") && e.target instanceof HTMLElement && "gone" in e.target.dataset) {
        hold.current = answeredIn(hold.current);
        return moveOnFrom(e.target);
      }
      // The letters are yours to pick (Settings > Shortcuts); Alt stays, since the shortcut that opened the panel holds it.
      const k = prefsRef.current.panelKeys;
      const code = codeOf(e);
      if (!e.altKey || e.ctrlKey || e.metaKey || e.repeat || ![k.approve, k.deny, k.clear, k.back].includes(code)) return;
      e.preventDefault();
      if (code === k.clear) {
        const row = current();
        if (!row) return;
        setKeyed(true);
        if (row.classList.contains("clearable")) row.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
        else refuse(row);
        return;
      }
      if (code === k.back) {
        hold.current = answeredIn(hold.current);
        setKeyed(true);
        return void takeBack();
      }
      const button = answerButton(current(), code === k.approve);
      if (!button || Date.now() - seen.current.at < SEEN_MS) return;
      hold.current = answeredIn(hold.current);
      button.click();
    },
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current.down(e);
    const up = (e: KeyboardEvent) => e.key === "Alt" && keys.current.up();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);
  // The shortcut's own keys, as Settings has them: its key alone moves on too.
  const [shortcut, setShortcut] = useState<string[]>(["alt", "Backquote"]);
  useEffect(() => {
    if (open && isTauri) void invoke<{ action: string; keys: string }[]>("shortcut_list").then((l) => l[0] && setShortcut(l[0].keys.split("+")), () => {});
    // Seen again from the start each time it opens, even a request you saw before.
    if (!open) {
      wanted.current = "";
      setKeyed(false);
      seen.current = { what: "", at: 0 };
    }
  }, [open]);
  useEffect(() => {
    if (open && keyed) warmDust();
  }, [open, keyed]);
  // A chat is always selected while you use keys: the one a tap goes to as it opens, and another when it leaves.
  useLayoutEffect(() => {
    if (!open || !keyed) return;
    // One you took back is here: on to it, and the ring stays with it as the list makes room.
    const back = wanted.current && rows().find((r) => r.dataset.chat === wanted.current);
    if (back) {
      wanted.current = "";
      selectChat(back.dataset.chat);
      form(back, dock.h === "right" ? -1 : 1);
      followRing();
    }
    if (!current()) {
      selectChat(firstChat(sessions, went.current));
      for (let k = 0; k < early.current.moves; k++) move(1);
      early.current.moves = 0;
    } else placeRing();
    const on = current();
    const what = `${on?.dataset.chat} ${on?.dataset.request}`;
    if (what !== seen.current.what) seen.current = { what, at: Date.now() };
    // Alt was let go while the panel was on its way.
    const gone = early.current.gone;
    if (gone) finish(gone);
  });

  /*
   * Our own pointer drag (not Motion's), so releasing runs exactly one animation:
   * the glide into the snapped spot. Motion's drag adds its own bounds animation
   * on release, which fought the glide and made the orb bounce back and forth.
   */
  const onOrbPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    if (isTauri) {
      // On the desktop the OS moves the whole window; we only need to notice the drag starting.
      grab.current = { px: e.clientX, py: e.clientY, ox: 0, oy: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, moved: false };
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragX.stop();
    dragY.stop();
    const r = e.currentTarget.getBoundingClientRect();
    const ox = dragX.get();
    const oy = dragY.get();
    const margin = 8;
    grab.current = {
      px: e.clientX,
      py: e.clientY,
      ox,
      oy,
      minX: ox + margin - r.left,
      maxX: ox + window.innerWidth - margin - r.right,
      minY: oy + margin - r.top,
      maxY: oy + window.innerHeight - margin - r.bottom,
      moved: false,
    };
  };

  const onOrbPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const g = grab.current;
    if (!g) return;
    const dx = e.clientX - g.px;
    const dy = e.clientY - g.py;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      g.moved = true;
      onDragStart();
      if (isTauri) {
        grab.current = null;
        // Where it was pressed stays under the pointer, wherever the drag takes it.
        void dragDesktop(g.px, g.py);
        return;
      }
    }
    dragX.set(Math.min(g.maxX, Math.max(g.minX, g.ox + dx)));
    dragY.set(Math.min(g.maxY, Math.max(g.minY, g.oy + dy)));
  };

  const onOrbPointerUp = () => {
    const g = grab.current;
    grab.current = null;
    if (g?.moved) onDragEnd();
  };

  /** Picking the orb up folds everything into it. */
  const onDragStart = () => {
    dragged.current = true;
    setExitMode("fold");
    setDragging(true);
    setOpen(false);
    setOrbHover(false);
  };

  /** Dropping it: snap to the nearest edge with a glide, then open away from that edge. */
  const onDragEnd = () => {
    const el = orbRef.current;
    if (el) {
      const dropped = el.getBoundingClientRect();
      const ox = dragX.get();
      const oy = dragY.get();
      flushSync(() => setDock(dockFromRect(dropped, window.innerWidth, window.innerHeight)));
      // Keep the orb exactly where it was dropped, then glide it into the snapped spot.
      // jump() sets the value without recording speed; set() would make this re-anchoring
      // look like a huge flick, and the glide would inherit it and overshoot wildly.
      const placed = el.getBoundingClientRect();
      dragX.jump(ox + dropped.left - placed.left);
      dragY.jump(oy + dropped.top - placed.top);
      animate(dragX, 0, { ...glide, velocity: 0 });
      animate(dragY, 0, { ...glide, velocity: 0 });
    }
    setTimeout(() => setDragging(false), 280);
    setTimeout(() => (dragged.current = false), 0);
  };

  /*
   * Desktop drag, strictly in order: collapse the window to just the orb, let
   * the OS move it until the button is released, measure where the orb really
   * is, glide to the edge, and only then let the window grow again.
   */
  const dragDesktop = async (grabX: number, grabY: number) => {
    let flipped = false;
    try {
      await dragWindow(grabX, grabY);
      const r = orbRef.current?.getBoundingClientRect();
      const result = r ? await settleAfterDrag(r, dock, prefsRef.current.snap) : null;
      flipped = !!result?.flip;
      if (result?.flip) {
        // Switching corners: fade the orb out, move it to the other corner of the
        // window while hidden, then let it land with a small pop.
        setReanchoring(true);
        await new Promise((ok) => setTimeout(ok, 80));
        await reanchor(result.side);
        setDock((d) => ({ ...d, ...result.side }));
        dockRef.current = { ...dockRef.current, ...result.side };
        await nextFrame();
      }
      // Next launch starts where you left it.
      if (result) setPref("corner", toCorner(result.side));
    } finally {
      // Even if moving the window failed, the orb comes back and takes clicks again.
      setReanchoring(false);
      setTimeout(
        () => {
          setDragging(false);
          dragged.current = false;
        },
        flipped ? 60 : GLIDE_MS + 60,
      );
    }
  };

  // Desktop: clicking anywhere outside Moonlet folds the panel.
  useEffect(() => {
    if (!isTauri) return;
    const onBlur = () => {
      clearTimeout(soon.current);
      soon.current = 0;
      early.current = { moves: 0, gone: null };
      hold.current = NO_HOLD;
      setOpen(false);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  const toggle = () => {
    if (dragged.current) return;
    setOpen((o) => !o);
  };

  /** Opens the session's project (in VS Code if you have it); a finished session counts as seen. A nudge opens its page of the hub. */
  const noticesRef = useRef(notices);
  noticesRef.current = notices;
  const openProject = useCallback((id: string) => {
    went.current[id] = Date.now();
    setExitMode("dismiss");
    dispatch({ type: "open", id, at: Date.now() });
    if (!isTauri) return;
    const nudge = noticesRef.current.find((n) => n.sessionId === id && n.kind === "nudge");
    if (nudge) void invoke("open_hub", { page: nudge.page ?? "overview" }).catch(() => {});
    else void invoke("open_project", { id }).catch(() => {});
  }, []);

  /** Approve sends the card back into the orb; deny just slides it away. */
  const answer = useCallback((id: string, requestId: number | undefined, allow: boolean) => {
    setExitMode(allow ? "fold" : "dismiss");
    // On the desktop the core answers that exact request and reports the new state (a stale answer is refused).
    if (isTauri) void invoke("answer", { id, requestId: requestId ?? 0, allow });
    else dispatch({ type: "answer", id, allow, at: Date.now() });
  }, []);

  const showStack = !open && !dragging && prefs.cards && notices.length > 0;

  /** Right-click the orb: a native menu with the things you'd reach for. */
  const showMenu = async (e: ReactMouseEvent) => {
    e.preventDefault();
    if (!isTauri) return;
    const item = (text: string, action: () => void) => MenuItem.new({ text, action });
    const here = toCorner(dockRef.current);
    const spot = (text: string, c: Corner) => item(c === here ? `${text}  (here)` : text, () => setPref("corner", c));
    const p = readPrefs();
    const menu = await Menu.new({
      items: [
        await item(open ? "Close panel" : "Open panel", () => setOpen((o) => !o)),
        await item("Open Moonlet hub", () => void invoke("open_hub", {})),
        await PredefinedMenuItem.new({ item: "Separator" }),
        await Submenu.new({
          text: "Move to",
          items: [await spot("Top right", "tr"), await spot("Top left", "tl"), await spot("Bottom right", "br"), await spot("Bottom left", "bl")],
        }),
        await item("Hide for an hour", () => void invoke("hide_orb", { minutes: 60 })),
        await Submenu.new({
          text: isPaused(p) ? "Notifications paused" : "Pause notifications",
          items: [
            ...(isPaused(p) ? [await item("Resume now", () => pauseNotifications("resume")), await PredefinedMenuItem.new({ item: "Separator" })] : []),
            await item("For 30 minutes", () => pauseNotifications("30")),
            await item("For an hour", () => pauseNotifications("60")),
            await item("Until tomorrow morning", () => pauseNotifications("morning")),
            await item("Until I turn them back on", () => pauseNotifications("off")),
          ],
        }),
        await PredefinedMenuItem.new({ item: "Separator" }),
        await item("Settings", () => void invoke("open_hub", { page: "settings" })),
        await item("Quit Moonlet", () => void invoke("quit_app")),
      ],
    });
    await menu.popup();
  };
  const showMoment = !!moment && !open && !dragging;
  // Opening the panel or picking the orb up puts the moment away.
  useEffect(() => {
    if (moment && (open || dragging)) endMoment();
  }, [moment, open, dragging, endMoment]);
  useEffect(() => {
    if (!moment) return;
    // The moondust and the streak's own sound arrive together, as the day settles in.
    const t = setTimeout(() => {
      if (soundOn) chime("streak", prefs.sound);
      if (!reducedMotion() && orbRef.current) bloom(orbRef.current, trailColors(moment.trail?.id ?? "moonlight", theme), moment.full || !!moment.trail);
    }, SETTLE_MS + 40);
    return () => clearTimeout(t);
    // Once for each moment, whatever else changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moment]);
  const showLabel = orbHover && !open && !showStack && !dragging && !showMoment;
  const parts = labelParts(sessions, state.doneToday);
  const asleep = prefs.dimIdle && sessions.every((s) => s.status === "idle");
  const anyWorking = sessions.some((s) => s.status === "working");
  const live = !anyWaiting && anyWorking;

  // The orbits, the aura and a waiting moonlet's ring move only while something is happening (src/motion.ts).
  const wrapRef = useRef<HTMLDivElement>(null);
  // On battery the orbits step instead of gliding at the screen's full rate (Settings > The orb).
  const lowPower = useOnBattery() && prefs.batterySaver;
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el || !(anyWorking || anyWaiting)) return;
    return ambient(el, [
      ...turning,
      breathing(".aura i", anyWaiting ? 1800 : 3600, 0.55, 1),
      ripple(".orb-halo", 1800, 2.7, 0.95),
      swelling(".orb-bloom", 1800, [0.8, 0.1], [1.1, 0.32]),
    ], { fps: lowPower ? LOW_POWER_FPS : undefined });
  }, [anyWorking, anyWaiting, lowPower]);
  const stackH = showStack ? stackHeight(notices, stackHover && notices.length > 1) : 0;

  /*
   * Desktop: one fixed window, opening toward the middle of the screen, so
   * hovering, cards and the panel never resize it (resizing a web view mid-
   * animation causes hitches). Clicks pass through its empty parts. It only
   * grows for an unusually tall panel, and collapses to the orb while dragged.
   */
  useEffect(() => {
    if (!isTauri || dragging) return;
    const panelNeed = open ? PAD - PANEL_INSET + panelH + 56 : 0;
    const stackNeed = showStack ? PAD + STACK_OFFSET + stackH + 56 : 0;
    fitWindow(dock, WINDOW_W, Math.max(WINDOW_H, panelNeed, stackNeed));
  }, [open, panelH, showStack, stackH, dragging, dock]);

  // The room the panel has, to the edge of the screen it opens on: asked each time it opens, so a moved orb, another
  // screen or a new resolution is always right. A longer list scrolls inside it.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void panelRoom(dock).then((px) => live && setPanelRoomPx(px), () => {});
    return () => {
      live = false;
    };
  }, [open, dock]);

  // Desktop: only the orb, the cards and the open panel catch clicks; the rest passes through.
  useEffect(() => {
    if (!isTauri) return;
    const update = () => {
      const rects: [number, number, number, number][] = [];
      const add = (el: Element | null, grow = 0) => {
        const r = el?.getBoundingClientRect();
        if (r && r.width && r.height) rects.push([r.left - grow, r.top - grow, r.width + grow * 2, r.height + grow * 2]);
      };
      add(orbRef.current, 4);
      if (open) add(document.querySelector(".shell"));
      if (showStack) add(document.querySelector(".stack"));
      if (showMoment) add(document.querySelector(".streak-pill"));
      setHitRects(rects);
    };
    const raf = requestAnimationFrame(update);
    const late = setTimeout(update, 520);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(late);
      window.removeEventListener("resize", update);
    };
  }, [open, panelH, showStack, stackH, showMoment, dragging, dock]);

  return (
    <div className="stage" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <motion.div
        className={`widget${reanchoring ? " reanchor" : ""}`}
        style={isTauri ? corner(dock, PAD, PAD) : { ...corner(dock, dock.dh, dock.dv), x: dragX, y: dragY }}
      >
        {/* Keyed by side so a fresh shell mounts after the orb moves to another corner. */}
        <motion.div
          key={`${dock.h}-${dock.v}`}
          className={`shell${open ? " open" : ""}`}
          initial={false}
          animate={
            open
              ? { ...corner(dock, -PANEL_INSET, -PANEL_INSET), width: PANEL_W, height: panelH, borderRadius: ORB_SIZE / 2 + PANEL_INSET }
              : { ...corner(dock, 0, 0), width: ORB_SIZE, height: ORB_SIZE, borderRadius: ORB_SIZE / 2 }
          }
          // By keyboard it has to be there as fast as you let go.
          transition={open && keyed ? { type: "spring", stiffness: 620, damping: 44, mass: 0.8 } : open ? { type: "spring", stiffness: 320, damping: 28, mass: 0.9 } : { type: "spring", stiffness: 420, damping: 38 }}
        >
          <AnimatePresence>
            {open && (
              <Panel
                key="panel"
                side={dock}
                sessions={sessions}
                agents={orbitAgents}
                usage={state.usage}
                theme={theme}
                now={now}
                doneToday={state.doneToday}
                agentMsToday={state.agentMsToday}
                streakDay={countsToday ? streak.current : 0}
                risk={risk}
                onOpen={openProject}
                onAnswer={answer}
                onClear={clearChat}
                onHeight={setPanelH}
                room={panelRoomPx}
                keyed={keyed}
                backs={backs}
                onSettings={() => {
                  setOpen(false);
                  if (isTauri) void invoke("open_hub", { page: "settings" });
                }}
              />
            )}
          </AnimatePresence>
        </motion.div>

        <NoticeStack
          notices={showStack ? notices : []}
          side={dock}
          now={now}
          exitMode={exitMode}
          foldMs={foldMs}
          onOpen={openProject}
          onAnswer={answer}
          onHoverChange={setStackHover}
        />

        <button
          ref={orbRef}
          className="orb-btn"
          style={corner(dock, 0, 0)}
          onPointerDown={onOrbPointerDown}
          onPointerMove={onOrbPointerMove}
          onPointerUp={onOrbPointerUp}
          onPointerCancel={onOrbPointerUp}
          onClick={toggle}
          onContextMenu={showMenu}
          onMouseEnter={() => !dragging && setOrbHover(true)}
          onMouseLeave={() => setOrbHover(false)}
          aria-label={`Moonlet: ${parts.map((p) => p.text).join(", ")}`}
          aria-expanded={open}
        >
          <motion.div
            ref={wrapRef}
            className={`orb-wrap${asleep ? " asleep" : ""}${anyWaiting ? " urgent" : ""}${live ? " live" : ""}`}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.94 }}
            transition={spring}
          >
            {/* Ambient light on the desktop behind the orb. */}
            <span className="aura">
              <i />
            </span>
            {/* The center shows what the old corner badge did, so nothing sits on top of the orbits. */}
            <Orb sessions={sessions} agents={orbitAgents} usage={prefs.usageArcs ? state.usage : NO_USAGE} theme={theme} unseen={open ? 0 : state.unseen.length} trail={trail.id} />
          </motion.div>
        </button>

        <AnimatePresence>
          {showMoment && (
            <StreakPill
              key="moment"
              moment={moment}
              side={dock}
              theme={theme}
              onHover={holdMoment}
              onOpen={() => {
                endMoment();
                if (isTauri) void invoke("open_hub", { page: "progress" }).catch(() => {});
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showLabel && (
            <motion.div
              key="label"
              className="label"
              style={corner(dock, ORB_SIZE + 10, (ORB_SIZE - 26) / 2)}
              initial={{ opacity: 0, x: dock.h === "right" ? 8 : -8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: dock.h === "right" ? 6 : -6 }}
              transition={spring}
            >
              {parts.map((p) => (
                <span key={p.status}>
                  <i style={{ background: STATUS[theme][p.status][1] }} />
                  {p.text}
                </span>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {!isTauri && (
        <div className="devbar">
          <span>Demo</span>
          <button onClick={() => demo?.demoApproval(state, dispatch)}>Approval</button>
          <button onClick={() => demo?.demoDone(state, dispatch)}>Done</button>
          <button onClick={() => setThemePref(themePref === "system" ? "dark" : themePref === "dark" ? "light" : "system")}>Theme: {themePref}</button>
          <button onClick={() => setWallpaper((w) => (w === "dark" ? "light" : "dark"))}>Wallpaper</button>
          <button onClick={() => setPref("sound", prefs.sound === "off" ? "glass" : "off")}>Sound: {prefs.sound === "off" ? "off" : "on"}</button>
          <button onClick={() => setDemoRun((n) => n + 1)}>Restart</button>
        </div>
      )}
    </div>
  );
}
