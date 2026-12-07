import "./progress.css";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { dayMonth, money } from "../../format";
import { Moon } from "../../components/Moon";
import { TrailStage, TrailThumb } from "../../components/Trail";
import { useResolvedTheme } from "../../hooks";
import { setPref, type Prefs } from "../../prefs";
import { daysLeft, phase, toNextTrail, TRAILS, trailsFor, wearing, type TrailId } from "../../streak";
import { bonusStars, share, thisWeek, toGo, type Challenge } from "../challenge";
import { medalSvg, constellation, metalOf } from "../medalArt";
import { builderStyle, closest, FAMILIES, firstTryOn, rank, RANKS, TIER_NAMES, trackedTasks, type Medal, type MedalId } from "../medals";
import { COMPARE, comparison, FREEZE_EVERY, MAX_FREEZES, monthPace, planValue, type Days, type StreakInfo } from "../model";
import { Heading, Jump, jumpTo } from "../sections";
import type { Hub } from "../useHub";
import { Html, Icon, useDraw, WebLink } from "../ui";
import { curve, planChart } from "../viz";


/** A freeze: a small ice crystal, held or not. */
export function Freeze({ held, size = 18 }: { held: boolean; size?: number }) {
  return (
    <svg className={`frz${held ? " held" : ""}`} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 2.5v15M3.5 6.25l13 7.5M3.5 13.75l13-7.5M10 2.5 8.4 4.1M10 2.5l1.6 1.6M10 17.5l-1.6-1.6M10 17.5l1.6-1.6" />
    </svg>
  );
}

/** What a medal's tier is called on its card. */
export const tierWord = (m: Medal) => (m.level === 0 ? (m.hidden ? "Hidden" : "Locked") : m.hidden ? "Rare" : TIER_NAMES[m.level - 1]);

export function Progress({ hub, prefs, streak, list, onShareMedal, onGo }: { hub: Hub; prefs: Prefs; streak: StreakInfo; list: Medal[]; onShareMedal: (m: Medal) => void; onGo: (page: "agents") => void }) {
  const { days } = hub;
  const week = useMemo(() => thisWeek(days), [days]);
  const bonus = useMemo(() => bonusStars(days), [days]);
  const r = rank(list, bonus);
  const style = builderStyle(days, streak);
  const near = closest(list);
  const earned = list.filter((m) => m.level > 0).length;
  const tiersEarned = list.reduce((a, m) => a + m.level, 0);
  const sky = useMemo(() => constellation(list, FAMILIES), [list]);
  const [open, setOpen] = useState<MedalId | null>(null);
  const opened = list.find((m) => m.id === open);

  return (
    <>
      <div className="p-head">
        <div>
          <h1 className="h1">Progress</h1>
          <p className="lead">Use your agents every day to grow your streak, unlock trails and earn medals.</p>
        </div>
      </div>
      <Jump parts={PARTS} />
      <div className="bento jumpy">
        <Heading id="streak" title="Streak" about="How many days in a row you've used your agents." />
        <StreakTile days={days} streak={streak} />
        <NextUp streak={streak} prefs={prefs} near={near} week={week} onMedal={setOpen} />

        <Heading id="trails" title="Trails" about="New looks for your orb. A longer streak unlocks more." />
        <Trails streak={streak} prefs={prefs} />

        <Heading id="medals" title="Medals" about="Each medal has three stars: bronze, silver, gold. Light them by how you work." />
        <section className="tile s6 pg-hero">
          <div className="pg-rank">
            <div className="t-lbl">Your journey, from Earth to deep space</div>
            <div className="pg-rank-n">{r.name}</div>
            {/* Every stop is a dot, so the way explains itself; a hover names it. */}
            <div className="pg-ladder" role="img" aria-label={`Stop ${r.index + 1} of ${RANKS.length}: ${r.name}`}>
              {RANKS.map(([at, name], k) => (
                <Fragment key={name}>
                  <span className={k === r.index ? "got on" : k < r.index ? "got" : ""} data-tip={`${name}: ${at} ${at === 1 ? "star" : "stars"}`} />
                  {k + 1 < RANKS.length && <i style={{ "--w": `${k < r.index ? 100 : k === r.index ? Math.max(6, r.progress * 100) : 0}%` } as CSSProperties} />}
                </Fragment>
              ))}
            </div>
            <div className="t-sub">
              {r.next ? <><b>{r.stars}</b> {r.stars === 1 ? "star" : "stars"} lit. {r.next.at - r.stars} more {r.next.at - r.stars === 1 ? "reaches" : "reach"} {r.next.name}.</> : <><b>{r.stars}</b> stars lit: as far as the journey goes.</>} Every medal tier lights one, and so does each weekly challenge you make.
            </div>
            <div className="pg-facts">
              <div>
                <span>Builder style</span>
                <b>{style.name}</b>
                <small>{style.about}</small>
              </div>
              <div>
                <span>Medals</span>
                <b>
                  {earned} of {list.length}
                </b>
                <small>{bonus ? `Plus ${bonus} ${bonus === 1 ? "star" : "stars"} from weekly challenges` : `${tiersEarned} of ${list.reduce((a, m) => a + (m.hidden ? 0 : m.tiers.length), 0)} medal stars lit`}</small>
              </div>
            </div>
          </div>
          <Html className="pg-sky" html={sky} />
        </section>

        <section className="tile s6 pg-medals">
          {FAMILIES.map((fam) => (
            <div className="pg-fam" key={fam.id}>
              <div className="pg-fam-h">
                <b>{fam.name}</b>
                <span>{fam.about}</span>
              </div>
              <div className="pg-fam-m">
                {list
                  .filter((m) => m.family === fam.id)
                  .map((m) => (
                    <MedalCard key={m.id} m={m} onOpen={() => setOpen(m.id)} />
                  ))}
              </div>
            </div>
          ))}
        </section>

        <Heading id="rework" title="Rework" about="How often work lands without fixes, and why the rest needed them." />
        <Rework days={days} />

        <Heading id="value" title="Value" about="What your agents' work would cost at API prices." />
        <PlanValue days={days} prefs={prefs} onGo={onGo} />
        <Compare days={days} />
      </div>
      {opened && <MedalSheet m={opened} onClose={() => setOpen(null)} onShare={() => onShareMedal(opened)} />}
    </>
  );
}

/** The page's parts, in order. */
const PARTS = [
  ["streak", "Streak"],
  ["trails", "Trails"],
  ["medals", "Medals"],
  ["rework", "Rework"],
  ["value", "Value"],
] as const;

/** The last 30 days of fixes, on days Moonlet counted them: tasks, first-try tasks, and fixes by cause. */
export function fixesLately(days: Days) {
  const month = days.last(30).filter((d) => d.s?.rework);
  return {
    tasks: month.reduce((a, d) => a + trackedTasks(d), 0),
    first: month.reduce((a, d) => a + firstTryOn(d), 0),
    unclear: month.reduce((a, d) => a + (d.s?.steersSpec ?? 0), 0),
    mistakes: month.reduce((a, d) => a + (d.s?.steersAgent ?? 0), 0),
  };
}

/** One number that matters (tasks that landed first try) and the fixes the rest took, split by cause. */
function Rework({ days }: { days: Days }) {
  const r = useMemo(() => fixesLately(days), [days]);
  const share = r.tasks ? r.first / r.tasks : 0;
  const fixes = r.unclear + r.mistakes;
  const C = 2 * Math.PI * 52;
  return (
    <section className="tile s6 rwk">
      <div className="rwk-ring" role="img" aria-label={`${Math.round(share * 100)}% of tasks landed first try`}>
        <svg viewBox="0 0 120 120" width="120" height="120" aria-hidden="true">
          <circle cx="60" cy="60" r="52" className="rwk-track" />
          <circle cx="60" cy="60" r="52" className="rwk-fill" strokeDasharray={`${C * share} ${C}`} transform="rotate(-90 60 60)" />
        </svg>
        <span>
          <b>{r.tasks ? `${Math.round(share * 100)}%` : "–"}</b>
          <small>first try</small>
        </span>
      </div>
      <div className="rwk-body">
        <div className="t-lbl">Last 30 days</div>
        <div className="rwk-head">{r.tasks ? `${r.first} of ${r.tasks} tasks needed no fixes` : "Counting from your next task"}</div>
        {fixes > 0 && (
          <>
            <div className="rwk-bar" aria-hidden="true">
              <i className="u" style={{ flexGrow: r.unclear }} />
              <i className="m" style={{ flexGrow: r.mistakes }} />
            </div>
            <div className="rwk-keys">
              <span>
                <i className="u" />
                <b>{r.unclear}</b> unclear {r.unclear === 1 ? "ask" : "asks"}
              </span>
              <span>
                <i className="m" />
                <b>{r.mistakes}</b> agent {r.mistakes === 1 ? "mistake" : "mistakes"}
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** One thing to go for: what it is, how far, and what it gives you. */
interface GoalProps {
  art: ReactNode;
  title: string;
  sub: string;
  share: number;
  onClick?: () => void;
}
function Goal({ art, title, sub, share, onClick }: GoalProps) {
  return (
    <button className="goal" onClick={onClick} disabled={!onClick}>
      <span className="goal-a">{art}</span>
      <span className="goal-t">
        <b>{title}</b>
        <small>{sub}</small>
        <i className="goal-b" style={{ "--w": `${Math.max(2, Math.min(100, share * 100))}%` } as CSSProperties} />
      </span>
    </button>
  );
}

/** This week's challenge, the next full moon, the next trail and the closest medal: the closest three. */
function NextUp({ streak, prefs, near, week, onMedal }: { streak: StreakInfo; prefs: Prefs; near: Medal | undefined; week: Challenge; onMedal: (id: MedalId) => void }) {
  const theme = useResolvedTheme(prefs.theme);
  const toFull = FREEZE_EVERY - phase(streak.current);
  const next = toNextTrail(streak);
  const art = useMemo(() => (near ? medalSvg(near, 44) : ""), [near]);
  const goals: GoalProps[] = [
    {
      art: <Moon day={streak.current} size={36} />,
      title: toFull ? `Full moon in ${daysLeft(toFull)}` : "Full moon today",
      sub: streak.freezes >= MAX_FREEZES ? `You already have ${MAX_FREEZES} freezes, the most you can save` : "Gives you a freeze, so one day off won't end your streak",
      share: phase(streak.current) / FREEZE_EVERY,
    },
  ];
  if (next) goals.push({ art: <TrailThumb id={next.trail.id} theme={theme} size={44} />, title: `${next.trail.name} in ${daysLeft(next.left)}`, sub: "A new trail for your orb", share: next.share, onClick: () => jumpTo("trails") });
  if (near?.next) goals.push({ art: <Html html={art} />, title: `${near.name}, ${TIER_NAMES[near.level].toLowerCase()} star`, sub: near.toNext, share: near.progress, onClick: () => onMedal(near.id) });
  goals.sort((a, b) => b.share - a.share);
  // The week's challenge always shows: it's the one goal that's new every Monday.
  const challenge: GoalProps = {
    art: <ChallengeArt met={week.met} />,
    title: week.met ? "This week's challenge, made" : week.title,
    sub: week.met ? "A bonus star on your journey. A new one comes on Monday" : `${toGo(week)} for a bonus star`,
    share: share(week),
  };
  return (
    <section className="tile s3">
      <div className="t-lbl">Next up</div>
      <div className="goals">{[challenge, ...goals.slice(0, 2)].map((g) => <Goal {...g} key={g.title} />)}</div>
    </section>
  );
}

/** The challenge's mark: a star in a ring, lit once you've made it. */
function ChallengeArt({ met }: { met: boolean }) {
  return (
    <svg className={`ch-art${met ? " met" : ""}`} width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" />
      <path d="M20 9.5l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L20 24.7l-6.1 3.4 1.4-6.8-5.1-4.7 6.9-.8z" />
    </svg>
  );
}

function MedalCard({ m, onOpen }: { m: Medal; onOpen: () => void }) {
  const art = useMemo(() => medalSvg(m, 72), [m]);
  const secret = m.hidden && m.level === 0;
  return (
    <button className={`mc${m.level ? " won" : ""}`} onClick={onOpen} style={m.level ? ({ "--glow": metalOf(m).glow } as CSSProperties) : undefined}>
      <Html className="mc-art" html={art} />
      <span className="mc-t">
        <span className="mc-n">{secret ? "Hidden medal" : m.name}</span>
        <span className={`mc-tier t${m.hidden ? "r" : m.level}`}>{tierWord(m)}</span>
        <span className="mc-s">{secret ? "Keep working to find it" : m.next ? `${TIER_NAMES[m.level]} at ${m.next.label}` : m.best}</span>
        {!secret && m.next && <i className="mc-bar" style={{ "--w": `${Math.max(3, Math.round(m.progress * 100))}%` } as CSSProperties} />}
      </span>
    </button>
  );
}

/** One medal up close: why it matters, every tier and when you earned it. */
function MedalSheet({ m, onClose, onShare }: { m: Medal; onClose: () => void; onShare: () => void }) {
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(() => onCloseRef.current(), 180);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  const art = useMemo(() => medalSvg(m, 168, { sheen: true }), [m]);
  const secret = m.hidden && m.level === 0;
  const fam = FAMILIES.find((f) => f.id === m.family)!;
  // In the window itself, not the page: wherever you've scrolled to, it opens in front of you.
  return createPortal(
    <>
      <div className={`scrim${closing ? " out" : ""}`} onClick={close} />
      <div className={`md-sheet${closing ? " out" : ""}`} role="dialog" aria-label={secret ? "Hidden medal" : m.name}>
        <button className="x" aria-label="Close" onClick={close}>
          <Icon id="i-x" size={14} />
        </button>
        <Html className={`md-art${m.level ? " won" : ""}`} html={art} style={m.level ? ({ "--glow": metalOf(m).glow } as CSSProperties) : undefined} />
        <div className="md-fam">{fam.name}</div>
        <h2 className="md-n">{secret ? "Hidden medal" : m.name}</h2>
        <p className="md-why">{secret ? "Some medals only show themselves once you've earned them. Keep working with your agents." : m.why}</p>
        {!secret && (
          <>
            {m.best && (
              <div className="md-best">
                Your best <b>{m.best}</b>
              </div>
            )}
            <ol className="md-tiers">
              {m.tiers.map((t, i) => {
                const done = !!t.earned;
                const isNext = i === m.level;
                return (
                  <li key={i} className={done ? "done" : isNext ? "next" : ""}>
                    <span className={`md-pip t${m.hidden ? "r" : i + 1}`} />
                    <span className="md-tn">{m.hidden ? "Rare" : TIER_NAMES[i]}</span>
                    <span className="md-tl">{t.label}</span>
                    <span className="md-tw">{done ? dayMonth(t.earned!) : isNext ? `${Math.floor(m.progress * 100)}%` : ""}</span>
                  </li>
                );
              })}
            </ol>
            {m.level < m.tiers.length && m.toNext && <div className="md-to">{m.toNext}</div>}
          </>
        )}
        <div className="md-b">
          <button className="btn solid" disabled={!m.level} onClick={onShare}>
            Share
          </button>
          <button className="btn ghost" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </>,
    document.querySelector(".win.hub")!,
  );
}

/** A small lock. */
function Lock() {
  return (
    <svg className="trl-lock" width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2.2" y="5.2" width="7.6" height="5.6" rx="1.4" fill="currentColor" />
      <path d="M3.9 5.2V3.6a2.1 2.1 0 0 1 4.2 0v1.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

/** The trails your streaks have earned, on an orb you can look at, and how far the next one is. */
function Trails({ streak, prefs }: { streak: StreakInfo; prefs: Prefs }) {
  const theme = useResolvedTheme(prefs.theme);
  const mine = trailsFor(streak.longest);
  const on = wearing(prefs.trail, streak.longest);
  const next = toNextTrail(streak);
  const [look, setLook] = useState<TrailId | null>(null);
  const shown = TRAILS.find((t) => t.id === look) ?? on;
  const has = mine.includes(shown);
  const picked = prefs.trail !== "latest" && mine.some((t) => t.id === prefs.trail);
  return (
    <section className="tile s6 trl-tile">
      <div className="trl-look">
        <TrailStage id={shown.id} theme={theme} />
        <b>{shown.name}</b>
        <span>{shown === on ? "On your orb now" : has ? "Yours. Click to wear it" : `Unlocks at a ${shown.days}-day streak`}</span>
      </div>
      <div className="trl-main">
        <h3 className="trl-h">{next ? `${daysLeft(next.left)} to ${next.trail.name}` : "You've unlocked them all"}</h3>
        <p className="trl-p">Trails are the tails behind the dots on your orb. Work with your agents every day to unlock new ones. You keep them forever.</p>
        {next && (
          <div className="trl-bar" role="img" aria-label={`Day ${streak.current} of ${next.of}`}>
            <i style={{ "--w": `${Math.max(2, Math.min(100, next.share * 100))}%` } as CSSProperties} />
            <span>
              Day {streak.current} of {next.of}
            </span>
          </div>
        )}
        <div className="trl-grid">
          {TRAILS.map((t) => {
            const got = mine.includes(t);
            const wears = t === on;
            return (
              <button
                key={t.id}
                className={`trl${got ? " has" : ""}${wears ? " on" : ""}${t === next?.trail ? " next" : ""}`}
                aria-pressed={wears}
                aria-disabled={!got}
                onClick={() => got && setPref("trail", t.id)}
                onMouseEnter={() => setLook(t.id)}
                onMouseLeave={() => setLook(null)}
                onFocus={() => setLook(t.id)}
                onBlur={() => setLook(null)}
              >
                <TrailThumb id={t.id} theme={theme} size={56} />
                <b>
                  {!got && <Lock />}
                  {t.name}
                </b>
                <span>{wears ? "On your orb" : got ? "Wear it" : t === next?.trail ? `${daysLeft(next.left)} to go` : `${t.days}-day streak`}</span>
              </button>
            );
          })}
        </div>
        {picked && (
          <button className="tr-auto" onClick={() => setPref("trail", "latest")}>
            Always wear the newest
          </button>
        )}
      </div>
    </section>
  );
}

function StreakTile({ days, streak }: { days: Days; streak: StreakInfo }) {
  const fortnight = days.last(14);
  return (
    <section className="tile s3">
      <div className="t-lbl">Your streak</div>
      <div className="num t-big pg-streak">
        <Moon day={streak.current} size={34} />
        {streak.current} {streak.current === 1 ? "day" : "days"}
      </div>
      <div className="t-sub">
        {streak.today ? "Today counts." : streak.current ? "Today's first prompt keeps it going." : "Your first prompt starts one."} Your best is <b>{streak.longest}</b>.
      </div>
      <div className="foot">
        <div className="pg-days" aria-label="The last 14 days">
          {fortnight.map((d, i) => {
            const frozen = streak.frozen.has(d.key);
            const cls = d.active ? "on" : frozen ? "frozen" : "";
            const label = `${d.date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" })}: ${d.active ? "worked" : frozen ? "covered by a freeze" : i === 13 ? "not yet" : "no work"}`;
            return (
              <span key={d.key} className={`pg-day ${cls}${i === 13 ? " today" : ""}`} data-tip={label}>
                {frozen && <Freeze held size={12} />}
              </span>
            );
          })}
        </div>
        <div className="pg-frz">
          <span className="pg-frz-i">
            {Array.from({ length: MAX_FREEZES }, (_, i) => (
              <Freeze key={i} held={i < streak.freezes} />
            ))}
          </span>
          <span>
            {streak.freezes ? `${streak.freezes} ${streak.freezes === 1 ? "freeze" : "freezes"} saved.` : "No freezes saved yet."} A freeze keeps your streak if you skip a day. Every {FREEZE_EVERY} days in a row is a full moon and gives you one, up to {MAX_FREEZES}.
          </span>
        </div>
      </div>
    </section>
  );
}

function PlanValue({ days, prefs, onGo }: { days: Days; prefs: Prefs; onGo: (page: "agents") => void }) {
  const value = planValue(days, prefs);
  const monthly = days.month().map((d) => d.cost);
  const monthValue = monthly.reduce((a, b) => a + b, 0);
  const pace = monthPace(value.price > 0 ? value.daily : monthly);
  // With a plan: the subscribed agents against its price. Without: all agent work this month, no plan line.
  const planRef = useDraw((el) => (value.price > 0 ? planChart(el, value.daily, value.price) : planChart(el, monthly, 0)), `${value.price}:${value.value}:${monthValue}`);
  return (
    <section className="tile s3">
      <div className="t-lbl">Plan value</div>
      {value.price > 0 ? (
        <>
          <div className="num t-big">
            {(value.value / value.price).toFixed(1)}
            <span className="t-unit">x</span>
          </div>
          <div className="t-sub">{value.paidOn ? <>Paid for itself on <b>{dayMonth(value.paidOn)}</b>, {money(value.value)} of work at API prices this month</> : <><b>{money(value.value)}</b> of work at API prices this month, against {money(value.price)}</>}</div>
        </>
      ) : (
        <>
          <div className="num t-big">{money(monthValue)}</div>
          <div className="t-sub">of agent work this month, at API prices</div>
        </>
      )}
      <div className="foot">
        {pace && (
          <div className="pv-pace">
            On pace for about <b>{money(pace.total)}</b> by {pace.by}
          </div>
        )}
        <div className="chart" ref={planRef} />
        {value.price <= 0 && (
          <div className="t-cta">
            <span>Add your plan to see how much it gives back.</span>
            <button className="btn ghost sm" onClick={() => onGo("agents")}>
              Add your plan
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function Compare({ days }: { days: Days }) {
  const cmp = comparison(days);
  const curveRef = useDraw((el) => cmp && curve(el, cmp.perDay, COMPARE.mean, COMPARE.p90), cmp?.perDay);
  return (
    <section className="tile s3 pg-cmp">
      <div className="pg-cmp-t">
        <div className="t-lbl">How you compare</div>
        {cmp ? (
          <>
            <div className="num t-big">{cmp.topPct <= 50 ? `Top ${cmp.topPct}%` : "Lighter than most"}</div>
            <div className="t-sub">of Claude Code developers, by work per active day at API prices</div>
            <div className="cmp-src">
              Average developer: ${COMPARE.mean} a day. 90% stay under ${COMPARE.p90}.{" "}
              <WebLink href={COMPARE.source}>Source</WebLink>
            </div>
          </>
        ) : (
          <>
            <div className="num t-big">Soon</div>
            <div className="t-sub">After a day with Claude Code, you'll see where you sit among Claude Code developers.</div>
          </>
        )}
      </div>
      <div className="chart pg-cmp-c" ref={curveRef} />
    </section>
  );
}
