import { AnimatePresence, motion } from "motion/react";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useStoredFlag } from "../hooks";
import { corner, ORB_SIZE, type Side } from "../dock";
import { placeRing } from "../keyboard";
import { chatName, chatPlace, contextHigh, contextLine, contextTip, dur, headline, helpersLine, money, nowLine, resetsIn, timeAgo, tokens, waiting } from "../format";
import { LOW_USAGE, ORB, spring, tightest, type ThemeName } from "../theme";
import { AGENT_NAMES, type AgentId, type RecentUse, type Session, type Status, type Usage } from "../types";
import { AgentMark } from "./AgentMark";
import { Clearable, Place } from "./Clearable";
import { Moon } from "./Moon";
import { Tip } from "./Tip";
import { Actions, AskLines, BodyLine } from "./NoticeCard";

const ORDER: Record<Status, number> = { "needs-you": 0, done: 1, working: 2, idle: 3 };
/** Space the header leaves for the orb: 8px inset + the orb + 12px gap. */
const ORB_ROOM = 8 + ORB_SIZE + 12;

/*
 * Layout grid, so everything lines up:
 *   16px   icon column starts (logos, status dots, centered at 24px)
 *   40px   text column starts
 *   16px   from the right edge, every right-aligned value ends
 */

interface PanelProps {
  side: Side;
  sessions: Session[];
  /** One section per agent on the orb, in orbit order. */
  agents: AgentId[];
  usage: Record<AgentId, Usage>;
  theme: ThemeName;
  now: number;
  doneToday: number;
  agentMsToday?: number;
  onOpen: (sessionId: string) => void;
  onAnswer: (sessionId: string, requestId: number | undefined, allow: boolean) => void;
  /** The day of your streak, once today counts. */
  streakDay?: number;
  /** In the evening, before today counts: the streak at stake and the time left to keep it. */
  risk?: { day: number; left: string };
  /** You pulled a finished chat away. */
  onClear: (sessionId: string) => void;
  onHeight: (h: number) => void;
  /** How tall it may be, to the edge of the screen (desktop.ts `panelRoom`): a longer list scrolls inside that. */
  room?: number;
  /** You're using the keyboard: the chat you're on has a ring. */
  keyed?: boolean;
  /** How often you took back clearing each chat: one that's back gets a row of its own. */
  backs?: Record<string, number>;
  /** The gear: opens the hub on Settings. */
  onSettings?: () => void;
}

export function Panel({ side, sessions, agents, usage, theme, now, doneToday, agentMsToday = 0, streakDay = 0, risk, onOpen, onAnswer, onClear, onHeight, keyed, backs = {}, onSettings, room = Number.POSITIVE_INFINITY }: PanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => onHeight(el.offsetHeight));
    ro.observe(el);
    onHeight(el.offsetHeight);
    return () => ro.disconnect();
  }, [onHeight]);

  // Cleared chats leave at once; the core confirms a moment later. One that comes back is a new moment: its `since`, or
  // once more taken back.
  const [cleared, setCleared] = useState<Record<string, string>>({});
  const moment = (s: Session) => `${s.since}/${backs[s.id] ?? 0}`;
  const clear = (s: Session) => {
    setCleared((c) => ({ ...c, [s.id]: moment(s) }));
    onClear(s.id);
  };
  const shown = sessions.filter((s) => cleared[s.id] !== moment(s));
  // One that comes back while its old row is still leaving gets a row of its own.
  const rowKey = (s: Session) => (cleared[s.id] ? `${s.id} ${cleared[s.id]}` : s.id);
  const away = side.h === "right" ? -1 : 1;
  const pinned = shown.filter((s) => s.status === "needs-you" || s.question).sort((a, b) => a.since - b.since);
  const { title, sub } = headline(sessions, doneToday, agentMsToday, streakDay > 0);
  // Running index for the staggered entrance.
  let order = 0;
  const enter = () => ({ className: "enter", style: { "--i": order++ } as CSSProperties });

  // The orb's row: what's happening, beside the orb, and settings at its far end. The orb itself is the brand,
  // so there's no wordmark band; the panel is all about what your agents are doing.
  const head = (
    <div className="p-head" style={side.h === "right" ? { paddingRight: ORB_ROOM } : { paddingLeft: ORB_ROOM }}>
      <div className="p-titles">
        <div className="p-title">{title}</div>
        <div className="p-sub">
          {streakDay > 0 && (
            <span className="p-streak">
              <Moon day={streakDay} size={12} />
              Day {streakDay}
            </span>
          )}
          {risk && (
            <span className="p-streak risk" title={`One prompt keeps your ${risk.day}-day streak`}>
              <Moon day={risk.day} size={12} />
              Day {risk.day} at risk, {risk.left} left
            </span>
          )}
          <Tip className="p-today" text={sub} whenCut>
            {sub}
          </Tip>
        </div>
      </div>
      <button className="gear" aria-label="Settings" title="Settings" onClick={onSettings}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
      </button>
    </div>
  );

  return (
    <motion.div
      ref={ref}
      className={`panel-body${keyed ? " keyed" : ""}`}
      style={corner(side, 0, 0)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: keyed ? { duration: 0.1 } : { delay: 0.1, duration: 0.22 } }}
      exit={{ opacity: 0, transition: { duration: 0.1 } }}
    >
      {keyed && <span className="key-ring" aria-hidden="true" />}
      {/* The orb's light, falling into the panel from its corner. */}
      <span className="moonlight" style={corner(side, -110, -110)} aria-hidden="true" />
      {side.v === "top" && head}
      <div
        className={`p-content${side.v === "bottom" ? " up" : ""}`}
        // Held to the screen below the orb's row (its height, 8px above and below the orb), never under 120px.
        style={Number.isFinite(room) ? { maxHeight: Math.max(120, room - (ORB_SIZE + 16)) } : undefined}
        onScroll={placeRing}
      >
        <AnimatePresence initial={false}>
        {pinned.map((s) => {
          const e = enter();
          return (
            <Place key={rowKey(s)} fast={keyed}>
            <Clearable can={s.status === "done" || s.status === "idle"} away={away} chat={s.id} request={s.requestId} className={`pin ${e.className}`} style={e.style} onOpen={() => onOpen(s.id)} onClear={() => clear(s)}>
              <div className="c-top">
                <AgentMark agent={s.agent} />
                <Tip className="c-proj" name={chatName(s)} text={chatPlace(s)}>
                  {chatName(s)}
                </Tip>
                <span className="c-time wait">{waiting(now - s.since)}</span>
              </div>
              <BodyLine text={s.summary} request={s.request} ask={s.ask} options={s.options} />
              {s.status !== "needs-you" && s.question && <AskLines text={s.question.text} options={s.question.options} />}
              <Actions agent={s.agent} canAnswer={s.canAnswer} ask={s.status === "needs-you" ? s.ask : "question"} onDeny={() => onAnswer(s.id, s.requestId, false)} onApprove={() => onAnswer(s.id, s.requestId, true)} />
            </Clearable>
            </Place>
          );
        })}
        </AnimatePresence>

        {agents.map((agent, i) => (
          <AgentSection key={agent} agent={agent} first={i === 0} sessions={shown} away={away} keyed={keyed} rowKey={rowKey} onClear={clear} usage={usage[agent]} theme={theme} now={now} onOpen={onOpen} enter={enter} />
        ))}
      </div>
      {side.v === "bottom" && head}
    </motion.div>
  );
}

interface SectionProps {
  agent: AgentId;
  first: boolean;
  sessions: Session[];
  usage: Usage;
  theme: ThemeName;
  now: number;
  away: 1 | -1;
  keyed?: boolean;
  rowKey: (s: Session) => string;
  onClear: (s: Session) => void;
  onOpen: (sessionId: string) => void;
  enter: () => { className: string; style: CSSProperties };
}

/** Rows shown per section before "Show N more". */
const MAX_ROWS = 4;

function AgentSection({ agent, first, sessions, usage, theme, now, away, keyed, rowKey, onClear, onOpen, enter }: SectionProps) {
  const head = enter();
  const [collapsed, setCollapsed] = useStoredFlag(`moonlet.collapsed.${agent}`);
  const [showAll, setShowAll] = useState(false);
  const mine = sessions.filter((s) => s.agent === agent);
  const rows = mine.filter((s) => s.status !== "needs-you" && !s.question).sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.since - a.since);
  const visible = showAll ? rows : rows.slice(0, MAX_ROWS);
  const more = rows.length - visible.length;
  const { fiveHour: h, weekly: w, recent } = usage;
  const left = tightest(usage);
  const resets = [
    h && `5-hour window: ${Math.round(h.leftPct)}% left, ${resetsIn(h, now)}`,
    w && `This week: ${Math.round(w.leftPct)}% left, ${resetsIn(w, now)}`,
    // Grok Build's week is one pool with Grok and Grok Bot; an old reading says how old.
    w && agent === "cursor" && `Shared with Grok and Grok Bot${usage.asOf && now - usage.asOf > 30 * 60_000 ? `, read ${timeAgo(now - usage.asOf)}` : ""}`,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <>
      {!first && <div className="sep" />}
      <button
        className={`sec-h ${head.className}`}
        style={head.style}
        aria-expanded={!collapsed}
        aria-label={collapsed ? `Show ${AGENT_NAMES[agent]} sessions` : `Hide ${AGENT_NAMES[agent]} sessions`}
        onClick={() => setCollapsed((c) => !c)}
      >
        <AgentMark agent={agent} />
        <span className="sec-name">{AGENT_NAMES[agent]}</span>
        <svg className={`chev${collapsed ? "" : " open"}`} width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M3 2.5 6 5 3 7.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {/* Folded: one tiny moonlet per session, so you still see the state at a glance. */}
        <AnimatePresence>
          {collapsed && rows.length > 0 && (
            <motion.span key="dots" className="sec-dots" initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -4 }} transition={{ duration: 0.18 }}>
              {rows.map((s, i) => (
                <i key={s.id} className={`r-dot ${s.status}`} style={{ "--d": i } as CSSProperties} />
              ))}
            </motion.span>
          )}
        </AnimatePresence>
        {left != null && (
          // One number: what's left of whichever limit runs out first. The tip has both windows.
          <Tip className="usage" text={resets}>
            <span className="u-pair">
              <b className={left < LOW_USAGE ? "low" : undefined}>{Math.round(left)}%</b>
              <em>left</em>
            </span>
            <UsageRing h={h?.leftPct} w={w?.leftPct} theme={theme} />
          </Tip>
        )}
        {!h && !w && recent && recent.tokens > 0 && (
          <Tip className="usage" text={recentNote(agent, recent)}>
            <span className="u-pair">
              <em>7 days</em>
              <b>{recent.cost >= 1 ? money(recent.cost) : tokens(recent.tokens)}</b>
            </span>
          </Tip>
        )}
      </button>
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            key="rows"
            className="sec-rows"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ height: { type: "spring", stiffness: 380, damping: 38 }, opacity: { duration: 0.18 } }}
          >
            <AnimatePresence initial={false}>
            {visible.map((s) => {
              const e = enter();
              const can = s.status === "done" || s.status === "idle";
              return (
                <Place key={rowKey(s)} fast={keyed}>
                <Clearable can={can} away={away} chat={s.id} className={`row ${e.className}`} style={e.style} onOpen={() => onOpen(s.id)} onClear={() => onClear(s)}>
                  <span className="r-icon">
                    <span className={`r-dot ${s.status}`} />
                  </span>
                  <span className="r-main">
                    <span className="r-top">
                      <Tip className="r-proj" name={chatName(s)} text={chatPlace(s)}>
                        {chatName(s)}
                      </Tip>
                      {!!s.helpers && <span className="r-branch r-helpers">{helpersLine(s.helpers)}</span>}
                      {/* A title needs the room; its folder and branch are a hover away. */}
                      {s.branch && !s.title && <span className="r-branch">{s.branch}</span>}
                      <span className="r-time">{since(s, now)}</span>
                      <span className="r-open">{can ? "Open, or pull away" : "Open"}</span>
                    </span>
                    <span className="r-line">
                      <Tip className="r-sum" text={nowLine(s, now)} whenCut>
                        {nowLine(s, now)}
                      </Tip>
                      {contextLine(s) && (
                        <Tip className={`r-ctx${contextHigh(s) ? " high" : ""}`} text={contextTip(s)}>
                          {contextLine(s)}
                        </Tip>
                      )}
                    </span>
                  </span>
                </Clearable>
                </Place>
              );
            })}
            </AnimatePresence>
            {more > 0 && (
              <button className="more" onClick={() => setShowAll(true)}>
                Show {more} more
              </button>
            )}
            {mine.length === 0 && <div className="empty">Nothing running right now</div>}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/** A row's time: how long it's been working ("now" for the first seconds), or how long ago it finished. */
function since(s: Session, now: number) {
  const ms = now - s.since;
  if (s.status === "done") return ms < 60_000 ? "just now" : `${dur(ms)} ago`;
  return ms < 10_000 ? "now" : dur(ms);
}

/** What the 7-day figure means, for agents whose plan limits Moonlet can't read. */
function recentNote(agent: AgentId, r: RecentUse) {
  const value = r.cost >= 1 ? `, ${money(r.cost)} at API prices${r.partial ? " (models without a public price aren't included)" : ""}` : "";
  return `${AGENT_NAMES[agent]}, last 7 days: ${tokens(r.tokens)} tokens${value}. ${AGENT_NAMES[agent]} doesn't publish how much each plan includes; its own usage page shows what's left.`;
}

/** Outer ring = week, inner ring = 5 hours (each drawn only when the plan reports it). Fills in when the panel opens. */
function UsageRing({ h, w, theme }: { h?: number; w?: number; theme: ThemeName }) {
  const t = ORB[theme];
  const ring = (r: number, pct: number | undefined, delay: number) =>
    pct !== undefined && (
      <g>
        <circle cx="11" cy="11" r={r} fill="none" stroke={t.track} strokeWidth="2" />
        <motion.circle
          cx="11"
          cy="11"
          r={r}
          fill="none"
          stroke={pct < LOW_USAGE ? t.ember : t.moon}
          strokeWidth="2"
          strokeLinecap="round"
          transform="rotate(-90 11 11)"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: Math.max(pct, 1) / 100 }}
          transition={{ ...spring, stiffness: 120, damping: 20, delay }}
        />
      </g>
    );
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      {ring(9, w, 0.12)}
      {ring(5, h, 0.2)}
    </svg>
  );
}
