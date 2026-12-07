import "./stories.css";
import { useId, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { Moon } from "../components/Moon";
import { MASCOT } from "../mascot";
import { reducedMotion } from "../moondust";
import type { Art, Insight } from "./insights";
import { medalSvg } from "./medalArt";
import { Html } from "./ui";

/**
 * Insights, told one at a time by the moonlet: a headline, a line about it and a drawing of the number. They go round
 * by themselves for as long as the hub is in front, and wait while you point at them.
 */
export function Stories({ notes, attention, onGo }: { notes: Insight[]; attention: boolean; onGo: (page: NonNullable<Insight["action"]>["page"]) => void }) {
  const [id, setId] = useState(notes[0]?.id);
  const touring = notes.length > 1 && !reducedMotion();
  const [poke, setPoke] = useState(0);
  const at = Math.max(0, notes.findIndex((n) => n.id === id));
  const n = notes[at];
  if (!n) return null;

  const go = (k: number) => setId(notes[(k + notes.length) % notes.length].id);
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  const key = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by || notes.length < 2) return;
    e.preventDefault();
    go(at + by);
  };

  return (
    <section
      className={`tile s6 stories${touring ? " touring" : ""}${attention ? "" : " held"}${notes.length > 1 ? "" : " one"}`}
      aria-roledescription="carousel"
      aria-label="Insights"
      onClick={() => notes.length > 1 && go(at + 1)}
      onKeyDown={key}
    >
      {notes.length > 1 && (
        <div className="st-bars">
          {notes.map((x, k) => (
            <button key={x.id} className={k < at ? "past" : k === at ? "on" : ""} aria-label={`Story ${k + 1} of ${notes.length}: ${x.title}`} aria-current={k === at} onClick={stop(() => go(k))}>
              <i key={k === at ? `${x.id} on` : x.id} onAnimationEnd={() => go(k + 1)} />
            </button>
          ))}
        </div>
      )}
      <div className="st-in" key={n.id}>
        {/* Its eyes open on the mood; a click on it plays its gesture again. */}
        <button className="st-moon" tabIndex={-1} aria-hidden="true" onClick={stop(() => setPoke((p) => p + 1))}>
          <span key={poke} data-mood={n.mood}>
            <img className="shut" src={MASCOT.sleepy} alt="" draggable={false} />
            <img className="open" src={MASCOT[n.mood]} alt="" draggable={false} />
          </span>
        </button>
        <div className="st-t">
          <div className="st-k">{n.kicker}</div>
          <div className="st-title">{n.title}</div>
          <div className="st-s">{n.sub}</div>
          {n.action && (
            <button className="btn ghost sm" onClick={stop(() => onGo(n.action!.page))}>
              {n.action.label}
            </button>
          )}
        </div>
        <div className="st-art" aria-hidden="true">
          <Drawing art={n.art} />
        </div>
      </div>
      {notes.length > 1 && (
        <button className="st-next" aria-label="Next story" onClick={stop(() => go(at + 1))}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </section>
  );
}

/** A point on a circle around the middle, `deg` clockwise from the top. */
const on = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return { cx: 60 + r * Math.cos(a), cy: 60 + r * Math.sin(a) };
};

/** The number behind a story, drawn the way Moonlet draws things: moons, orbits and light. */
function Drawing({ art }: { art: Art }) {
  const id = useId().replace(/[^\w-]/g, "");
  const ball = (name: string) => `url(#${id}${name})`;
  const defs = (
    <defs>
      <radialGradient id={`${id}pearl`} cx="36%" cy="30%" r="80%">
        <stop offset="0" className="sa-p1" />
        <stop offset=".6" className="sa-p2" />
        <stop offset="1" className="sa-p3" />
      </radialGradient>
      <radialGradient id={`${id}gold`} cx="36%" cy="30%" r="80%">
        <stop offset="0" stopColor="#FFF1D6" />
        <stop offset=".6" stopColor="#FFC861" />
        <stop offset="1" stopColor="#C4800E" />
      </radialGradient>
      <radialGradient id={`${id}dark`} cx="36%" cy="30%" r="80%">
        <stop offset="0" className="sa-d1" />
        <stop offset=".6" className="sa-d2" />
        <stop offset="1" className="sa-d3" />
      </radialGradient>
    </defs>
  );
  const svg = (children: React.ReactNode) => (
    <svg className="sa" width="124" height="124" viewBox="0 0 120 120">
      {defs}
      {children}
    </svg>
  );
  const ring = (r: number, share: number, className: string, width = 6, delay = 0) => (
    <circle cx="60" cy="60" r={r} pathLength={100} className={`sa-draw ${className}`} strokeWidth={width} strokeDasharray={`${Math.max(0, Math.min(1, share)) * 100} 100`} transform="rotate(-90 60 60)" style={{ "--d": `${delay}s` } as CSSProperties} />
  );
  const moons = (count: number, fill: string, r: number, size: number) =>
    Array.from({ length: count }, (_, k) => <circle key={k} className="sa-pop" {...on(r, (k * 360) / count + 14)} r={size} fill={fill} style={{ "--d": `${0.25 + k * 0.07}s` } as CSSProperties} />);

  switch (art.kind) {
    case "lap": {
      // Once round is paid for; the second lap is what's extra.
      const extra = Math.min(1, art.value - 1);
      return svg(
        <>
          <circle cx="60" cy="60" r="37" className="sa-track" strokeWidth="6" />
          {ring(37, art.value, art.value >= 1 ? "gold low" : "gold")}
          {extra > 0 && ring(49, extra, "gold", 6, 0.55)}
          <circle cx="60" cy="60" r="20" fill={ball("gold")} />
          {extra > 0 && <circle className="sa-pop" {...on(49, extra * 360)} r="5.5" fill="#fff" style={{ "--d": "1.1s" } as CSSProperties} />}
        </>,
      );
    }
    case "week": {
      const top = Math.max(1, ...art.hours);
      const p = art.hours.map((h, k) => ({ x: 12 + k * 16, y: 82 - (h / top) * 46, r: 2.6 + (h / top) * 5.2, lit: h > 0 }));
      return svg(
        <>
          <path d={`M${p.map((q) => `${q.x} ${q.y}`).join("L")}`} className="sa-line" pathLength={100} />
          {p.map((q, k) => (
            <circle key={k} className={`sa-pop ${q.lit ? (k === 6 ? "sa-now" : "sa-star") : "sa-off"}`} cx={q.x} cy={q.y} r={q.r} style={{ "--d": `${0.15 + k * 0.08}s` } as CSSProperties} />
          ))}
        </>,
      );
    }
    case "orbit":
      return svg(
        <>
          <circle cx="60" cy="60" r="48" className="sa-track thin" strokeWidth="1.5" />
          <circle cx="60" cy="60" r="30" fill={ball("dark")} />
          <text x="60" y="60" className="sa-n">
            {art.count}
          </text>
          {moons(Math.min(8, art.count), ball(art.waiting ? "gold" : "pearl"), 48, 6)}
        </>,
      );
    case "left":
      return svg(
        <>
          <circle cx="60" cy="60" r="46" className="sa-track" strokeWidth="7" />
          {ring(46, art.pct / 100, "ember", 7)}
          <circle cx="60" cy="60" r="33" fill={ball("dark")} />
          <text x="60" y="60" className="sa-n small">
            {Math.round(art.pct)}%
          </text>
        </>,
      );
    case "run":
      // A long turn: most of the way round, with the comet at its head.
      return svg(
        <>
          <circle cx="60" cy="60" r="46" className="sa-track thin" strokeWidth="1.5" />
          {ring(46, 0.82, "ion", 5)}
          <circle className="sa-pop" {...on(46, 0.82 * 360)} r="8" fill={ball("pearl")} style={{ "--d": ".85s" } as CSSProperties} />
          <circle cx="60" cy="60" r="22" fill={ball("dark")} />
        </>,
      );
    case "versus": {
      const small = Math.max(9, Math.min(30, 34 / Math.sqrt(Math.max(1, art.ratio))));
      return svg(
        <>
          <circle className="sa-pop" cx="30" cy={94 - small} r={small} fill={ball("dark")} style={{ "--d": ".1s" } as CSSProperties} />
          <circle className="sa-pop" cx="80" cy={94 - 34} r="34" fill={ball("pearl")} style={{ "--d": ".3s" } as CSSProperties} />
        </>,
      );
    }
    case "moon":
      return <Moon day={art.day} size={88} />;
    case "medal":
      return (
        <span className="sa-medal">
          <Html html={medalSvg(art.medal, 92)} />
          {svg(
            <>
              <circle cx="60" cy="60" r="55" className="sa-track" strokeWidth="4" />
              {ring(55, art.medal.progress, "gold", 4)}
            </>,
          )}
        </span>
      );
  }
}
