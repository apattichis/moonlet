import { Fragment, useId, type ReactNode } from "react";
import { ORB_SIZE } from "../dock";
import { clockwise as turnsClockwise, orbitsFor } from "../orbits";
import { AGENT_ORDER, type AgentId, type Session, type Status, type Usage } from "../types";
import type { TrailId } from "../streak";
import { LOW_USAGE, ORB, STATUS, tightest, type ThemeName } from "../theme";
import { Trail, TrailDefs } from "./Trail";

/*
 * One meaning per element, so the orb reads at a glance:
 *   moving moonlets   = sessions working (evenly spaced, never overlapping), in the center's pearl
 *   amber moonlet     = that agent needs you; it stops at the top of its orbit
 *   amber center + n  = n sessions need you (amber is the orb's only colour, kept for this)
 *   pearl center + ✓  = finished work you haven't looked at yet
 *   calm pearl        = all good
 *   arc on each orbit = that agent's 5-hour usage left
 * Idle and finished sessions draw nothing on the orb; the panel lists them.
 *
 * Drawn on a 48-unit grid, rendered at ORB_SIZE. No line thinner than a pixel;
 * depth comes from the material (gloss, rim, inner shading), not decoration.
 */

/* Geometry on a 48-unit drawing; the orbits' radii come from orbits.ts, one orbit per agent shown. */
const CENTER_R = 5.6;
/** Starting angle per orbit, so neighbouring orbits' moonlets don't line up. */
const OFFSET: Record<AgentId, number> = { claude: 0, codex: 45, cursor: 100 };
const MAX_PER_ORBIT = 6;
const STATUSES: Status[] = ["working", "needs-you", "done", "idle"];

const f = (n: number) => n.toFixed(2);

function pt(r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [24 + r * Math.cos(a), 24 + r * Math.sin(a)];
}

/** Clockwise arc from a0 to a1 degrees (0 = 12 o'clock). */
function arc(r: number, a0: number, a1: number) {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f(x1)} ${f(y1)}`;
}

/** Rotate a child around the orb's center; angle changes glide instead of jumping. */
const around = (deg: number) => ({
  transform: `rotate(${deg}deg)`,
  transformOrigin: "24px 24px",
  transformBox: "view-box" as const,
  transition: "transform .7s cubic-bezier(.2,.8,.2,1)",
});

interface OrbProps {
  sessions: Session[];
  /** The agents with an orbit: connected ones you show on the orb. */
  agents: AgentId[];
  usage: Record<AgentId, Usage>;
  theme: ThemeName;
  /** Folded notifications not yet seen; shown as the check. */
  unseen?: number;
  /** What its moonlets pull behind them (streak.ts). */
  trail?: TrailId;
}

/** One orbit: where it is, how it turns, and its moonlets' size. */
interface Lane {
  agent: AgentId;
  r: number;
  moon: number;
  cw: boolean;
}

/*
 * Stacked layers, in the original drawing order: the body and tracks; one layer per agent with its working
 * moonlets; the glow under waiting moonlets; each waiting moonlet's ring and the glow behind the center;
 * then the waiting moonlets and the center. Everything that moves is a layer of its own, which the
 * compositor turns, scales or fades without redrawing anything; animating shapes inside one SVG would
 * repaint the orb on every frame for as long as an agent works or waits.
 */
export function Orb({ sessions, agents, usage, theme, unseen = 0, trail = "moonlight" }: OrbProps) {
  const id = useId().replace(/[^\w-]/g, "");
  const waiting = sessions.filter((s) => s.status === "needs-you").length;
  const lastDone = Math.max(0, ...sessions.filter((s) => s.status === "done").map((s) => s.since));
  const center = waiting ? "attention" : unseen > 0 ? "fresh" : "calm";
  const working = (agent: AgentId) => sessions.filter((s) => s.agent === agent && s.status === "working").slice(0, MAX_PER_ORBIT);
  const asking = (agent: AgentId) => Math.min(3, sessions.filter((s) => s.agent === agent && s.status === "needs-you").length);
  const layout = orbitsFor(agents);
  const lanes: Lane[] = AGENT_ORDER.filter((a) => layout.r[a] != null).map((agent, i) => ({ agent, r: layout.r[agent]!, moon: layout.moon, cw: turnsClockwise(i) }));

  return (
    <div className="orb-art" style={{ width: ORB_SIZE, height: ORB_SIZE }}>
      <Layer>
        <Body gid={`${id}b`} theme={theme} lastDone={lastDone} />
        {lanes.map((lane) => (
          <Track key={lane.agent} lane={lane} left={tightest(usage[lane.agent])} theme={theme} />
        ))}
      </Layer>
      {lanes.map((lane) => {
        const turning = working(lane.agent);
        return (
          turning.length > 0 && (
            <div key={lane.agent} className={`spin-layer${lane.cw ? "" : " rev"}`}>
              <Layer>
                <Moonlets lane={lane} working={turning} gid={`${id}${lane.agent}`} theme={theme} trail={trail} />
              </Layer>
            </div>
          )
        );
      })}
      <Layer>
        <StatusFills gid={`${id}t`} theme={theme} />
        {lanes.map((lane) => (
          <Waiting key={lane.agent} lane={lane} count={asking(lane.agent)} gid={`${id}t`} part="glow" />
        ))}
      </Layer>
      {lanes.map((lane) => (
        <Halos key={lane.agent} lane={lane} count={asking(lane.agent)} theme={theme} />
      ))}
      {center === "attention" && <Bloom gid={`${id}t`} />}
      <Layer>
        {lanes.map((lane) => (
          <Waiting key={lane.agent} lane={lane} count={asking(lane.agent)} gid={`${id}t`} part="moon" />
        ))}
        <Center mode={center} count={waiting} gid={`${id}t`} theme={theme} />
      </Layer>
    </div>
  );
}

function Layer({ children }: { children: ReactNode }) {
  return (
    <svg width={ORB_SIZE} height={ORB_SIZE} viewBox="0 0 48 48" className="orb-layer" aria-hidden="true">
      {children}
    </svg>
  );
}

/** A status's moonlet fill and its soft glow, as `{gid}-{status}` and `{gid}-{status}-g`. */
function StatusFills({ gid, theme, only }: { gid: string; theme: ThemeName; only?: Status }) {
  const S = STATUS[theme];
  return (
    <defs>
      {(only ? [only] : STATUSES).map((k) => (
        <Fragment key={k}>
          <radialGradient id={`${gid}-${k}`} cx="35%" cy="30%" r="75%">
            <stop offset="0" stopColor={S[k][0]} />
            <stop offset="1" stopColor={S[k][1]} />
          </radialGradient>
          <radialGradient id={`${gid}-${k}-g`}>
            <stop offset="0" stopColor={S[k][1]} stopOpacity=".4" />
            <stop offset="1" stopColor={S[k][1]} stopOpacity="0" />
          </radialGradient>
        </Fragment>
      ))}
    </defs>
  );
}

/** Material: body, inner shading, gloss, pearl rim, and the glint when something finishes. */
function Body({ gid, theme, lastDone }: { gid: string; theme: ThemeName; lastDone: number }) {
  const t = ORB[theme];
  return (
    <>
      <defs>
        <radialGradient id={`${gid}-body`} cx="34%" cy="24%" r="86%">
          <stop offset="0" stopColor={t.b0} />
          <stop offset=".52" stopColor={t.b1} />
          <stop offset="1" stopColor={t.b2} />
        </radialGradient>
        <radialGradient id={`${gid}-gloss`}>
          <stop offset="0" stopColor="#FFFFFF" stopOpacity={t.specO} />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${gid}-rim`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity={t.rimO} />
          <stop offset=".28" stopColor="#C9D6FF" stopOpacity={t.rimO * 0.6} />
          <stop offset=".5" stopColor="#E6D6FF" stopOpacity={t.rimO * 0.25} />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="23.6" fill={`url(#${gid}-body)`} />
      <circle cx="24" cy="24" r="22.5" fill="none" stroke={t.depth} strokeWidth="1.6" />
      <ellipse cx="17.5" cy="12.5" rx="11" ry="6.2" transform="rotate(-32 17.5 12.5)" fill={`url(#${gid}-gloss)`} />
      <circle cx="24" cy="24" r="23.25" fill="none" stroke={`url(#${gid}-rim)`} strokeWidth=".8" />
      {lastDone > 0 && (
        <g key={`glint-${lastDone}`} className="glint">
          <path d={arc(23.25, -24, 24)} fill="none" stroke="#FFFFFF" strokeOpacity=".8" strokeWidth="1" strokeLinecap="round" />
        </g>
      )}
    </>
  );
}

/**
 * An agent's orbit. A plan's limits show only when they matter: once what's left drops under LOW_USAGE, the
 * orbit warms to coral and its arc shows how little is left. Above that, a plain track.
 */
function Track({ lane, left, theme }: { lane: Lane; left?: number; theme: ThemeName }) {
  const t = ORB[theme];
  const r = lane.r;
  const low = left != null && left < LOW_USAGE;
  return (
    <>
      <circle cx="24" cy="24" r={r} fill="none" stroke={low ? t.ember : t.track} strokeOpacity={low ? 0.28 : 1} strokeWidth=".9" />
      {low && left > 0.5 && <path d={arc(r, 0, left * 3.6)} fill="none" stroke={t.ember} strokeOpacity=".85" strokeWidth="1.2" strokeLinecap="round" />}
    </>
  );
}

/** Working sessions: evenly spaced, turning together (the layer they're on turns), so they never collide. */
function Moonlets({ lane, working, gid, theme, trail }: { lane: Lane; working: Session[]; gid: string; theme: ThemeName; trail: TrailId }) {
  const { agent, r, moon, cw: clockwise } = lane;
  const y = 24 - r;
  // A trail ends before the next moonlet begins.
  const pull = { id: trail, r, moon, clockwise, gid, theme, room: 360 / working.length - ((moon * 2) / r) * 57.3 };
  return (
    <>
      <StatusFills gid={gid} theme={theme} only="working" />
      <TrailDefs {...pull} />
      {working.map((s, i) => (
        <g key={s.id} style={around(OFFSET[agent] + (i * 360) / working.length)}>
          {/* Launch: one fast extra lap when a session starts working. */}
          <g key={`go-${s.since}`} className={`boost${clockwise ? "" : " rev"}`}>
            <g className="fade-in">
              <Trail {...pull} />
            </g>
            <circle cx="24" cy={y} r={f(moon * 1.75)} fill={`url(#${gid}-working-g)`} />
            <circle className="pop" cx="24" cy={y} r={moon} fill={`url(#${gid}-working)`} />
          </g>
        </g>
      ))}
    </>
  );
}

/** Where the i-th of `count` waiting moonlets sits, in degrees from the top of its orbit: side by side, a moonlet and a gap apart. */
function waitingAngle({ r, moon }: Lane, i: number, count: number) {
  const step = (((moon * 2 + 1.6) / r) * 180) / Math.PI;
  return (i - (count - 1) / 2) * step;
}

/** Waiting sessions stop at the top of their agent's orbit: the glow under them, or the moonlets themselves. */
function Waiting({ lane, count, gid, part }: { lane: Lane; count: number; gid: string; part: "glow" | "moon" }) {
  const { r, moon } = lane;
  const y = 24 - r;
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <g key={i} style={around(waitingAngle(lane, i, count))}>
          {part === "glow" ? (
            <circle cx="24" cy={y} r={f(moon * 1.85)} fill={`url(#${gid}-needs-you-g)`} />
          ) : (
            <circle className="pop" cx="24" cy={y} r={moon} fill={`url(#${gid}-needs-you)`} />
          )}
        </g>
      ))}
    </>
  );
}

/** A point on the 48-unit grid as a share of the orb, for a layer's transform origin. */
const share = (u: number) => `${f((u / 48) * 100)}%`;

/**
 * The ring that ripples out of each waiting moonlet. Each ring is a layer of its own: the outer one turns to
 * its moonlet's place (gliding when another joins), the inner one grows from that moonlet (src/motion.ts).
 */
function Halos({ lane, count, theme }: { lane: Lane; count: number; theme: ThemeName }) {
  const { r, moon } = lane;
  const y = 24 - r;
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="orb-pulse" style={{ transform: `rotate(${waitingAngle(lane, i, count)}deg)`, transition: "transform .7s cubic-bezier(.2,.8,.2,1)" }}>
          <div className="orb-pulse orb-halo" style={{ transformOrigin: `${share(24)} ${share(y)}` }}>
            <Layer>
              <circle cx="24" cy={y} r={moon} fill="none" stroke={STATUS[theme]["needs-you"][1]} strokeWidth=".7" />
            </Layer>
          </div>
        </div>
      ))}
    </>
  );
}

/** The glow behind the center while something needs you, swelling on a layer of its own (src/motion.ts). */
function Bloom({ gid }: { gid: string }) {
  return (
    <div className="orb-pulse orb-bloom">
      <Layer>
        <circle cx="24" cy="24" r={CENTER_R + 3.2} fill={`url(#${gid}-needs-you-g)`} />
      </Layer>
    </div>
  );
}

/** The center says the one thing that matters most right now. */
function Center({ mode, count, gid, theme }: { mode: "attention" | "fresh" | "calm"; count: number; gid: string; theme: ThemeName }) {
  if (mode === "attention") {
    return (
      <g key="attention" className="pop">
        <circle cx="24" cy="24" r={CENTER_R} fill={`url(#${gid}-needs-you)`} />
        <text x="24" y="24.35" textAnchor="middle" dominantBaseline="central" className="orb-count" fill="#3A2600">
          {count > 9 ? "9+" : count}
        </text>
      </g>
    );
  }
  // One pearl, resting small or grown to carry the check: it glides between the two (styles.css), never swaps.
  // Only "needs you" takes a colour on the orb.
  return (
    <g key="pearl" className="pop">
      <g className={`pearl${mode === "fresh" ? " fresh" : ""}`}>
        <circle className="pearl-glow" cx="24" cy="24" r={CENTER_R + 2.8} fill={`url(#${gid}-working-g)`} />
        <circle className="pearl-body" cx="24" cy="24" r={CENTER_R} fill={`url(#${gid}-working)`} />
        <path className="pearl-check" pathLength={1} d="M21.6 24.1 23.3 25.8 26.6 22.3" fill="none" stroke={theme === "dark" ? "#1B1E25" : "#FFFFFF"} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </g>
  );
}
