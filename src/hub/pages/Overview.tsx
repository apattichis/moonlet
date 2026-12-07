import { useEffect, useMemo, useRef } from "react";
import { duration, ResetsIn, resetsIn, tokens, weekdayDate } from "../../format";
import { useNow } from "../../hooks";
import type { Prefs } from "../../prefs";
import { tightest, type ThemeName } from "../../theme";
import { AGENT_NAMES, AGENT_ORDER, showsLimits } from "../../types";
import { MASCOT } from "../../mascot";
import { insights } from "../insights";
import { LiveList } from "../LiveList";
import type { Medal } from "../medals";
import { averages, WORDS, type StreakInfo } from "../model";
import type { Hub } from "../useHub";
import { Stories } from "../Stories";
import { Html } from "../ui";
import { makePulse, orb, stars } from "../viz";
import { Moon } from "../../components/Moon";
import { daysLeft, toNextTrail } from "../../streak";
import { Freeze } from "./Progress";
import { WrappedBanner } from "../wrapped/Banner";

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};
const times = (x: number) => `${x.toFixed(1)}x`;

type Go = "agents" | "progress" | "history";

interface Props {
  hub: Hub;
  streak: StreakInfo;
  list: Medal[];
  prefs: Prefs;
  theme: ThemeName;
  /** The hub is in front of you. */
  attention: boolean;
  onShare: () => void;
  onGo: (page: Go) => void;
  /** Your year in review (src/hub/wrapped). */
  onWrapped: () => void;
}

/** Now: what your agents are doing, one quiet line about today, and the few things worth acting on. */
export function Overview({ hub, prefs, theme, streak, list, attention, onShare, onGo, onWrapped }: Props) {
  const { live, days } = hub;
  const now = useNow(30_000);
  // Stars only over the open sky to the right of the number, never behind the words.
  const sky = useMemo(() => stars(9, 55, 42), []);
  const waiting = live.sessions.filter((s) => s.status === "needs-you");
  const working = live.sessions.filter((s) => s.status === "working");
  const today = days.ago(0);
  const avg = averages(days);
  const connected = (hub.agents ?? []).filter((a) => a.connected || a.partial).map((a) => a.agent);
  const nextTrail = toNextTrail(streak);
  const notes = insights(days, live, prefs, list, streak, connected, now);
  const date = weekdayDate(new Date(now));

  // The moving parts: tokens a minute and its pulse, one gliding line whose head carries the big number.
  const pulseEl = useRef<HTMLDivElement>(null);
  const tpmEl = useRef<HTMLDivElement>(null);
  const pulse = useRef<ReturnType<typeof makePulse>>(null);

  useEffect(() => {
    const el = pulseEl.current!;
    const p = (pulse.current = makePulse(el, tpmEl.current));
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      p.draw();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      p.stop();
    };
  }, []);

  useEffect(() => {
    pulse.current?.set(live.pulse, live.pulseAt);
  }, [live.pulse, live.pulseAt]);

  // The same orbits as the desktop orb: agents you're using right now (a session of theirs is around), inner to
  // outer. What's left of a plan shows only when it runs low.
  const tracks = AGENT_ORDER.filter((a) => prefs.showOnOrb[a] !== false && live.sessions.some((s) => s.agent === a)).map((a) => {
    const left = tightest({ fiveHour: live.limits[a]?.fiveHour, weekly: live.limits[a]?.weekly });
    return { left: left === undefined ? null : left / 100, moons: working.filter((s) => s.agent === a).length };
  });
  const trackKey = JSON.stringify(tracks);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const heroOrb = useMemo(() => orb(104, { count: waiting.length, theme, tracks }), [waiting.length, theme, trackKey]);
  const limited = AGENT_ORDER.filter((a) => connected.includes(a) && showsLimits(a, live.limits[a]));

  return (
    <div>
      <header className="t-head">
        <div>
          <h1 className="h1">{greeting()}</h1>
          <p className="lead" style={{ marginTop: 4 }}>
            {date}.{waiting.length > 0 && ` ${waiting.length === 1 ? "One agent is" : `${waiting.length} agents are`} waiting for you.`}
          </p>
        </div>
        <button className="btn solid" onClick={onShare}>
          Share your week
        </button>
      </header>
      <div className="bento">
        <WrappedBanner where="overview" onOpen={onWrapped} />
        <section className="tile hero s4">
          <Html html={sky} />
          <div className="hero-top">
            <div>
              <div className="t-lbl">
                <span className={`live-dot${working.length ? "" : " still"}`}>
                  <i />
                </span>
                Right now
              </div>
              <div className="num hero-big" ref={tpmEl} />
              <div className="hero-unit">
                {working.length
                  ? `tokens a minute, across ${working.length === 1 ? "one agent" : `${working.length} agents`}`
                  : live.tokensPerMinute > 0
                    ? "tokens a minute, winding down as your agents finish"
                    : "tokens a minute. Your agents are resting"}
              </div>
            </div>
            <Html className="hero-orb" html={heroOrb} />
          </div>
          <div className="pulse" ref={pulseEl} />
        </section>

        <section className="tile s2">
          <div className="t-lbl">Live sessions</div>
          {live.sessions.length ? (
            <LiveList sessions={live.sessions} now={now} max={4} empty="" />
          ) : (
            <div className="rest">
              {/* Breathes, with crescents drifting off it, while the hub is in front (motion.ts sleeping). */}
              <span className="rest-moon">
                <img src={MASCOT.sleepy} alt="" draggable={false} />
                <i className="zz" />
                <i className="zz" />
              </span>
              <p className="t-empty">Your agents are resting. Start Claude Code, Codex or Grok Build and they show up here.</p>
            </div>
          )}
        </section>

        <section className="tile s6 td" aria-label="Today">
          <div className="td-c">
            <span className="td-l">Agent time today</span>
            <span className="num td-v">{duration(today.hours * 3_600_000)}</span>
            <span className="td-s">{avg.day && today.hours >= avg.day * 0.05 ? `${times(today.hours / avg.day)} your average day` : "So far today"}</span>
          </div>
          <div className="td-c">
            <span className="td-l">Written today</span>
            <span className="num td-v">{tokens(today.output * WORDS)} words</span>
            <span className="td-s">{tokens(today.output)} tokens</span>
          </div>
          <button className="td-c td-go" onClick={() => onGo("progress")}>
            <span className="td-l">Streak</span>
            <span className="num td-v">
              {streak.current > 0 && <Moon day={streak.current} size={18} className="td-moon" />}
              {streak.current} {streak.current === 1 ? "day" : "days"}
              {streak.freezes > 0 && (
                <span className="td-frz" title={`${streak.freezes} ${streak.freezes === 1 ? "freeze" : "freezes"} held`}>
                  {Array.from({ length: streak.freezes }, (_, i) => (
                    <Freeze key={i} held size={14} />
                  ))}
                </span>
              )}
            </span>
            <span className="td-s">{streak.today ? (nextTrail ? `${daysLeft(nextTrail.left)} to ${nextTrail.trail.name}` : "Today counts") : streak.current ? "One prompt keeps it going" : "Your first prompt starts one"}</span>
          </button>
          {limited.map((a) => {
            const five = live.limits[a]?.fiveHour, wk = live.limits[a]?.weekly;
            const left = five ?? wk;
            return (
              <div className="td-c" key={a}>
                <span className="td-l">{AGENT_NAMES[a]}</span>
                <span className={`num td-v${left && left.leftPct < 20 ? " low" : ""}`}>{left ? `${Math.round(left.leftPct)}% left` : "Not yet"}</span>
                <span className="td-s">{five ? ResetsIn(five, now) : wk ? `This week, ${resetsIn(wk, now)}` : a === "claude" ? "After a reply in the terminal; the Claude app doesn't report them" : "Limits arrive after the next reply"}</span>
              </div>
            );
          })}
        </section>

        <Stories notes={notes} attention={attention} onGo={onGo} />
      </div>
    </div>
  );
}
