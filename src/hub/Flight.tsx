import "./flight.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { MASCOT } from "../mascot";
import { AGENT_NAMES, AGENT_ORDER } from "../types";
import { ahead, along, BALL, FIRST_WORDS, FLIGHTS, goals, MARS_FLAG, MOON_FLIGHTS, onMoon, pointAt, pose, replay, says, SKY, stretch, talks, whereAt, type Face } from "./flights";
import { columns, dateAtHours, projectTotals, totals, WORDS, workLine, type Day, type Days } from "./model";
import { tipText } from "./viz";

/** Each face, as the mascot's picture of it. */
const FACES: [Face, string][] = [["sleepy", MASCOT.sleepy], ["neutral", MASCOT.neutral], ["curious", MASCOT.curious], ["hello", MASCOT.hello], ["focused", MASCOT.sunrise], ["cheer", MASCOT.cheer]];
const count = (n: number) => Math.round(n).toLocaleString("en-GB");
const plural = (n: number, one: string) => `${count(n)} ${n === 1 ? one : `${one}s`}`;
/** "23h", "7.7h", "48m". */
export const hoursText = (h: number) => (h >= 10 ? `${count(Math.floor(h))}h` : h >= 1 ? `${h.toFixed(1)}h` : `${Math.round(h * 60)}m`);
/** A big number, short: "2.9M", "812k". */
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : count(n));
const dayMonth = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const HOUR = 3_600_000;

/** The Moon's craters, or Mars's plains: [x, y, radius] from its middle. */
const CRATERS = [[-30, -34, 15], [22, -46, 9], [36, 4, 18], [-8, 8, 11], [-44, 18, 12], [10, 44, 16], [-24, 52, 8], [54, 38, 7], [2, -18, 6], [-58, -10, 6]];
const PLAINS = [[-20, 10, 30], [26, -18, 20], [38, 30, 15], [-42, -28, 11], [4, 48, 13]];
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const STARS = Array.from({ length: 74 }, () => [rnd() * SKY.w, rnd() * (SKY.h - 26), 0.35 + rnd() * rnd() * 1.1, 0.12 + rnd() * 0.5]).filter(([x, y]) => !(x < 430 && y < 130) && !(x > 640 && y > 296) && !(x > 480 && x < 610 && y > 120 && y < 190) && Math.hypot(x - BALL.x, y - BALL.y) > BALL.ring + 8);

/** Your hours as a flight (flights.ts), and under it where they went. */
export function Flight({ days, list, range }: { days: Days; list: Day[]; range: "week" | "month" | "all" }) {
  const all = useMemo(() => workLine(days.all), [days]);
  const where = useMemo(() => whereAt(all.hours), [all]);
  const t = useMemo(() => totals(list), [list]);
  const cols = useMemo(() => columns(projectTotals(list)), [list]);
  const [pick, setPick] = useState<number | null>(null);
  const [how, setHow] = useState(false);
  const { flight, n, from, stage, next } = where;
  const [news, fact] = says(where);
  const mars = flight.to === "mars";

  // The flown part of this flight, as distances along the line.
  const now = along(flight, where.h);
  const far = (hours: number) => along(flight, hours - from);
  const keys = useMemo(() => new Set(list.map((d) => d.key)), [list]);
  const mine = useMemo(() => all.pieces.filter((p) => p.end > from), [all, from]);
  const started = mine.find((p) => keys.has(p.day.key));
  const litFrom = range === "all" ? 0 : started ? Math.max(0, far(started.start)) : now;
  const byDay = useMemo(() => {
    const out = new Map<string, { day: Day; start: number; end: number }>();
    for (const p of mine) {
      const had = out.get(p.day.key);
      if (had) had.end = p.end;
      else out.set(p.day.key, { day: p.day, start: p.start, end: p.end });
    }
    return [...out.values()];
  }, [mine]);
  const flown = stretch(0, now, flight);
  const dots = useMemo(() => {
    const out: [number, number][] = [];
    const ship = pose(flight, where.h);
    for (const d of byDay.slice(0, -1)) {
      const p = pointAt(far(d.end), flight), last = out[out.length - 1];
      if (far(d.end) >= now || Math.hypot(p[0] - ship.x, p[1] - ship.y) < 40 || (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 20)) continue;
      out.push(p);
    }
    return out;
  }, [byDay, where, now]);
  const parts = cols.map((c) => {
    const names = new Set(c.names);
    return mine.filter((p) => names.has(p.name) && keys.has(p.day.key)).map((p) => stretch(far(p.start), Math.min(now, far(p.end)), flight)).join("");
  });

  // It takes off once, the first time you can see it, and the hours count up with it. A click on it flies it again.
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const played = useRef(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el || seen) return;
    const look = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold: 0.45 });
    look.observe(el);
    return () => look.disconnect();
  }, [seen]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ship = el.querySelector<SVGGElement>(".fl-ship")!, number = el.querySelector<HTMLElement>(".fl-n")!, dotsG = el.querySelector<SVGGElement>(".fl-dots")!;
    const lines = [...el.querySelectorAll<SVGPathElement>(".fl-lit path")], base = el.querySelector<SVGPathElement>(".fl-was")!, dotted = el.querySelector<SVGPathElement>(".fl-ahead")!;
    const flag = el.querySelector(".fl-flag.mine");
    // The goals under the sky follow the flight as it plays: each one done as the moonlet passes it.
    const goalItems = [...(el.parentElement?.querySelectorAll<HTMLLIElement>(".fl-goals li") ?? [])];
    /** Show this hour of the flight. */
    const show = (h: number, rest: boolean) => {
      const end = along(flight, h), p = pose(flight, h);
      ship.setAttribute("transform", `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) scale(${p.size.toFixed(3)})`);
      ship.dataset.face = p.face;
      ship.classList.toggle("legs", p.down > 0);
      ship.classList.toggle("burn", p.down > 0 && p.down < 1);
      // Down: dust, a hop and stars, and up goes the flag. Not when it was there already.
      if (p.down === 1 && ship.dataset.down && ship.dataset.down !== "1") ship.classList.add("touch");
      if (p.down < 1) ship.classList.remove("touch");
      ship.dataset.down = String(p.down);
      el.classList.toggle("talks", talks(flight, h));
      flag?.classList.toggle("furled", flight.to === "mars" ? p.down < 1 : h < flight.land);
      for (const l of lines) l.style.strokeDasharray = `0 ${litFrom} ${Math.max(0, end - litFrom)} 9999`;
      base.style.strokeDasharray = `${Math.max(0, end)} 9999`;
      number.textContent = hoursText(where.h > 0 ? t.hours * (h / where.h) : t.hours);
      dotted.setAttribute("d", ahead(stage, end, flight));
      dotsG.style.opacity = rest ? "1" : "0";
      goals({ flight, h }).forEach((g, i) => {
        const li = goalItems[i];
        if (!li) return;
        li.className = g.state;
        li.style.setProperty("--on", String(g.on));
      });
    };
    if (played.current || still()) {
      played.current = true;
      return show(where.h, true);
    }
    if (!seen) return show(0, false);
    const tape = replay(where);
    let frame = 0, began = 0;
    el.classList.add("flying");
    const step = (at: number) => {
      began ||= at;
      const done = at - began >= tape.ms;
      show(tape.at(at - began), done);
      if (!done) return void (frame = requestAnimationFrame(step));
      played.current = true;
      el.classList.remove("flying");
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [seen, again, where, flight, stage, litFrom, t.hours]);

  const used = AGENT_ORDER.filter((a) => t.hoursBy[a] > 0).sort((a, b) => t.hoursBy[b] - t.hoursBy[a]);
  const place = (x: number, y: number) => ({ left: `${(x / SKY.w) * 100}%`, top: `${(y / SKY.h) * 100}%` });
  const goalAt = stage === "home" ? place(318, 248) : place(BALL.x - BALL.ring - 66, BALL.y - 17);
  const landing = pose(FLIGHTS[0], MOON_FLIGHTS[0].land);
  const picked = pick === null ? undefined : cols[pick];
  return (
    <section className="tile s6 fl">
      <div className={`fl-sky${picked ? " picking" : ""}`} ref={box}>
        <svg viewBox={`0 0 ${SKY.w} ${SKY.h}`} role="img" aria-label={`${news} ${fact}`}>
          <defs>
            <radialGradient id="fl-moon" cx="36%" cy="30%" r="78%"><stop offset="0" stopColor="#fff" /><stop offset=".34" stopColor="#E6EAF2" /><stop offset=".68" stopColor="#A2ACBE" /><stop offset=".9" stopColor="#566073" /><stop offset="1" stopColor="#39414f" /></radialGradient>
            <radialGradient id="fl-mars" cx="36%" cy="30%" r="78%"><stop offset="0" stopColor="#FFD9B4" /><stop offset=".32" stopColor="#E79A66" /><stop offset=".66" stopColor="#B25A34" /><stop offset=".9" stopColor="#5F2A1B" /><stop offset="1" stopColor="#3A1912" /></radialGradient>
            <linearGradient id="fl-crater" x1=".2" y1=".1" x2=".8" y2=".95"><stop offset="0" stopColor="#48536a" stopOpacity=".42" /><stop offset=".6" stopColor="#5b6780" stopOpacity=".16" /><stop offset="1" stopColor="#fff" stopOpacity=".22" /></linearGradient>
            <radialGradient id="fl-plain"><stop offset=".2" stopColor="#6d2f1c" stopOpacity=".36" /><stop offset="1" stopColor="#6d2f1c" stopOpacity="0" /></radialGradient>
            <radialGradient id="fl-glow"><stop offset=".42" stopColor={mars ? "#F0A070" : "#b9cdf5"} stopOpacity=".26" /><stop offset=".62" stopColor={mars ? "#F0A070" : "#b9cdf5"} stopOpacity=".08" /><stop offset="1" stopColor={mars ? "#F0A070" : "#b9cdf5"} stopOpacity="0" /></radialGradient>
            <radialGradient id="fl-earth"><stop offset=".9" stopColor="#0c1530" /><stop offset=".975" stopColor="#23468f" /><stop offset=".996" stopColor="#86b2ff" /><stop offset="1" stopColor="#dbe8ff" /></radialGradient>
            <radialGradient id="fl-air"><stop offset=".84" stopColor="#6E9CF5" stopOpacity=".5" /><stop offset=".9" stopColor="#6E9CF5" stopOpacity=".16" /><stop offset="1" stopColor="#6E9CF5" stopOpacity="0" /></radialGradient>
            <radialGradient id="fl-halo"><stop offset=".42" stopColor="#c8d7ff" stopOpacity=".2" /><stop offset=".66" stopColor="#c8d7ff" stopOpacity=".07" /><stop offset="1" stopColor="#c8d7ff" stopOpacity="0" /></radialGradient>
            <linearGradient id="fl-gold" x1="0" x2="1"><stop offset="0" stopColor="#F0D592" /><stop offset=".5" stopColor="#C99A45" /><stop offset="1" stopColor="#7E5A20" /></linearGradient>
            <linearGradient id="fl-fire" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#fff" /><stop offset=".35" stopColor="#FFE3A0" stopOpacity=".95" /><stop offset="1" stopColor="#FF9A4A" stopOpacity="0" /></linearGradient>
            <filter id="fl-blur" filterUnits="userSpaceOnUse" x="0" y="0" width={SKY.w} height={SKY.h}><feGaussianBlur stdDeviation="5" /></filter>
          </defs>
          {STARS.map(([x, y, r, o], i) => <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={o} />)}
          <circle cx={BALL.x} cy={BALL.y} r={BALL.r * 2.3} fill="url(#fl-glow)" />
          {!mars && <circle cx={BALL.x} cy={BALL.y} r={BALL.ring} fill="none" stroke="#fff" strokeOpacity=".13" />}
          <circle cx={BALL.x} cy={BALL.y} r={BALL.r} fill={`url(#fl-${flight.to})`} />
          {(mars ? PLAINS : CRATERS).map(([x, y, r], i) => {
            // Rounder in the middle, thinner toward the edge, as on a ball.
            const k = Math.sqrt(1 - (x * x + y * y) / (BALL.r * BALL.r)), a = (Math.atan2(y, x) * 180) / Math.PI;
            return <g key={i} transform={`translate(${BALL.x + x} ${BALL.y + y}) rotate(${a}) scale(${k.toFixed(2)} 1) rotate(${-a})`}><circle r={r} fill={mars ? "url(#fl-plain)" : "url(#fl-crater)"} /></g>;
          })}
          {mars && <ellipse cx={BALL.x - 6} cy={BALL.y - BALL.r + 9} rx="24" ry="6.5" fill="#fff" opacity=".75" />}
          {mars
            ? stage === "stay" && <Flag at={MARS_FLAG} mine tip="<b>Mars</b><br><span class='t3'>You live here now</span>" />
            : FLIGHTS.slice(0, where.landings).map((f, i) => f.to === "moon" && <Flag key={f.by} at={onMoon(f.at)} mine={i === n} tip={flagTip(i, all.hours, days.all)} />)}
          <circle cx="40" cy="706" r="476" fill="url(#fl-air)" />
          <circle cx="40" cy="706" r="400" fill="url(#fl-earth)" />
          <path className="fl-ahead" d={ahead(stage, now, flight)} />
          <path className="fl-was" d={flown} />
          <g className="fl-lit">
            <path className="fl-shine" d={flown} />
            <path d={flown} style={{ strokeWidth: 2.6 }} />
          </g>
          {parts.map((d, i) => <g key={i} className={`fl-part${pick === i ? " on" : ""}`}><path className="fl-shine" d={d} /><path d={d} style={{ strokeWidth: 3.2 }} /></g>)}
          <g className="fl-dots">{dots.map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="4.2" fill="#0c0e14" /><circle cx={x} cy={y} r="2.6" fill="#fff" /></g>)}</g>
          {byDay.map((d) => <path key={d.day.key} className="fl-day" d={stretch(Math.max(0, far(d.start)), Math.min(now, far(d.end)), flight)} data-tip={dayTip(d.day)} />)}
          <g className="fl-ship" onClick={() => { played.current = false; setAgain(again + 1); }} data-tip={where.h > 0 ? "<span class='t3'>Click to fly it again</span>" : undefined}>
            <circle r="60" fill="url(#fl-halo)" />
            <g className="fl-lander">
              <path className="fl-flame" d="M-5 30Q-9 44 0 60Q9 44 5 30Z" />
              <path d="M-11 18L-24 34M11 18L24 34M-9 27L-22 33M9 27L22 33" style={{ stroke: "#C9A45A", strokeWidth: 2 }} />
              <path d="M-29 35h10M19 35h10" style={{ stroke: "#E7D3A0", strokeWidth: 2.6 }} />
              <path d="M-14 15H14L11 27H-11Z" style={{ fill: "url(#fl-gold)" }} />
              <path d="M-4.5 27H4.5L6.5 32H-6.5Z" style={{ fill: "#4b4f5c" }} />
            </g>
            <g className="fl-dust">{[-1, 1].map((d) => <ellipse key={d} cx={d * 16} cy="36" rx="13" ry="4" style={{ "--dx": `${d * 22}px` } as CSSProperties} />)}</g>
            <g className="fl-body">{FACES.map(([f, src]) => <image key={f} className={f} href={src} x="-33" y="-33" width="66" height="66" />)}</g>
            <g className="fl-stars">{[[-30, -24], [-12, -40], [14, -42], [33, -22], [-38, 0], [40, 2]].map(([x, y], i) => <path key={i} d="M0-5Q.6-.6 5 0Q.6.6 0 5Q-.6.6-5 0Q-.6-.6 0-5Z" style={{ "--x": `${x}px`, "--y": `${y}px`, "--d": `${i * 0.06}s` } as CSSProperties} />)}</g>
          </g>
        </svg>
        <div className="fl-say">
          <div className="fl-big"><span className="fl-n">{hoursText(t.hours)}</span><small>of agent work{range === "week" ? " this week" : range === "month" ? " this month" : ""}</small></div>
          <p><b>{news}</b> {fact}</p>
          <span>{stage === "stay" ? "After seven flights" : `${mars ? "Flight 7" : `Flight ${n + 1} of 6`}, ${plural(Math.floor(where.h), "hour")} in`}</span>
        </div>
        {next && <div className="fl-goal" style={goalAt}><b>{next.name}</b>{plural(next.hours, "hour")} to go</div>}
        {flight === FLIGHTS[0] && <FirstWords at={place(landing.x, landing.y)} />}
        <div className="fl-pick">{picked && <><b>{picked.name}</b><span>{picked.about}</span></>}</div>
      </div>
      <div className="fl-goals">
        <ol>
          {goals(where).map((g) => (
            <li key={g.name} className={g.state} style={{ "--on": g.on } as CSSProperties}>
              <i />
              <b>{g.name}</b>
              <span>{g.at ? plural(g.at, "hour") : "Start"}</span>
            </li>
          ))}
        </ol>
        <button type="button" aria-expanded={how} onClick={() => setHow(!how)}>
          How it works
        </button>
      </div>
      <div className={`fl-how${how ? " open" : ""}`} aria-hidden={!how}>
        <ul>
          <li>
            <b>Your agents fly it</b>
            Every hour they work moves your moonlet one hour along, on the real Apollo timetable.
          </li>
          <li>
            <b>Follow the goals</b>
            Reach the Moon, land, plant your flag and fly home. Your flag stays there.
          </li>
          <li>
            <b>Six flights, then Mars</b>
            Each one follows a real Moon landing. After the sixth, you leave for Mars.
          </li>
          <li>
            <b>You never go back</b>
            Days off cost nothing. Point at the line to see a day, or at a project to see its part.
          </li>
        </ul>
      </div>
      {cols.length > 0 ? (
        <div className="fl-cols" style={{ gridTemplateColumns: `repeat(${cols.length},minmax(0,1fr))` }}>
          {cols.map((c, i) => (
            <div key={c.name} className={pick === i ? "on" : ""} tabIndex={0} onMouseEnter={() => setPick(i)} onMouseLeave={() => setPick(null)} onFocus={() => setPick(i)} onBlur={() => setPick(null)}>
              <span className="fl-name">{c.name}</span>
              <span className="fl-h">{hoursText(c.ms / HOUR)}</span>
              <span className="fl-s">{c.quick ? plural(c.chats, "chat") : plural(c.tasks, "task")}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="fl-none">{all.hours > 0 ? "No agent work in this time yet." : "It takes off with your agents' first hour. Their projects show here."}</p>
      )}
      {cols.length > 0 && (
        <div className="fl-foot">
          <span><b>{count(t.tasks)}</b> {Math.round(t.tasks) === 1 ? "task" : "tasks"} finished</span>
          <span><b>{short(t.output * WORDS)}</b> words written</span>
          <i>{used.map((a) => <span key={a}>{AGENT_NAMES[a]} <b>{hoursText(t.hoursBy[a])}</b></span>)}</i>
        </div>
      )}
    </section>
  );
}

/** What your moonlet says on its first landing: a bubble beside it, the words coming one by one. */
function FirstWords({ at }: { at: CSSProperties }) {
  let n = 0;
  return (
    <div className="fl-words" style={at} aria-hidden="true">
      <div>
        {/* The bubble and its tail are one shape, so their edge is one line. */}
        <svg width="272" height="94" viewBox="0 0 272 94">
          <defs>
            <linearGradient id="fl-bub" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#2C3342" /><stop offset="1" stopColor="#171B24" /></linearGradient>
            <linearGradient id="fl-rim" x1="1" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#CFE0FF" stopOpacity=".55" /><stop offset=".45" stopColor="#fff" stopOpacity=".16" /><stop offset="1" stopColor="#fff" stopOpacity=".07" /></linearGradient>
          </defs>
          <path d="M18 .5H240C247 .5 258 .5 271 3C266 12 261 17 257.500 20V75.500A18 18 0 0 1 239.500 93.500H18A17.500 17.500 0 0 1 .5 76V18A17.500 17.500 0 0 1 18 .5Z" />
        </svg>
        {FIRST_WORDS.map((l) => (
          <p key={l}>
            {l.split(" ").map((w) => (
              <span key={w + n} style={{ "--n": n++ } as CSSProperties}>{w} </span>
            ))}
          </p>
        ))}
        <small style={{ "--n": n + 2 } as CSSProperties}>Neil Armstrong, 1969</small>
      </div>
    </div>
  );
}

/** `mine` is this flight's: it goes up when it lands. */
function Flag({ at: [x, y], tip, mine }: { at: [number, number]; tip: string; mine?: boolean }) {
  return (
    <g className={`fl-flag${mine ? " mine" : ""}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} data-tip={tip}>
      <rect x="-5" y="-21" width="18" height="24" fill="transparent" />
      <g>
        <path d="M0 0V-18" stroke="#1b2130" strokeWidth="1.7" strokeLinecap="round" />
        <path d="M.6-18h10l-2.8 3.5 2.8 3.5H.6z" fill="#3E73E6" />
      </g>
    </g>
  );
}

/** When a flight landed, from its real hours. */
function flagTip(i: number, hours: number, days: Day[]): string {
  let from = 0;
  for (const f of FLIGHTS.slice(0, i)) if (f.to === "moon") from += f.home;
  const f = FLIGHTS[i];
  if (f.to !== "moon") return "";
  const when = from + f.land <= hours ? dateAtHours(days, from + f.land) : undefined;
  return `<b>Flight ${i + 1}</b><br><span class='t3'>You landed ${f.site}${when ? `, ${dayMonth(when)}` : ""}</span>`;
}

function dayTip(d: Day): string {
  const when = d.date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" });
  const by = projectTotals([d]);
  const what = by.slice(0, 3).map((p) => `${tipText(p.name)} ${hoursText(p.ms / HOUR)}`).join("<br>");
  return `<b>${when}: ${hoursText(d.hours)}</b><br><span class='t3'>${what}${by.length > 3 ? `<br>and ${by.length - 3} more` : ""}</span>`;
}
