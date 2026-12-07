import { useEffect, useRef } from "react";
import { ORB, STATUS, type ThemeName } from "../theme";
import type { TrailId } from "../streak";

/*
 * The trails a moonlet can pull, drawn on the orb's 48-unit grid with the moonlet at the top of its orbit. Still
 * drawings: the layer they're on turns, so a fancier trail costs no more than the plain one. The moonlet itself is
 * always the same pearl, and no trail uses amber or coral: those mean something on the orb.
 */

const f = (n: number) => n.toFixed(2);

function pt(r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [24 + r * Math.cos(a), 24 + r * Math.sin(a)];
}

/** An arc from `a0` to `a1` degrees (0 = 12 o'clock), the short way round when they're under half a turn apart. */
function arc(r: number, a0: number, a1: number) {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M${f(x0)} ${f(y0)}A${f(r)} ${f(r)} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${f(x1)} ${f(y1)}`;
}

/** A tail that starts `w` wide at the moonlet and thins to a point `deg` behind it (or the part of it between two shares of its length). */
function taper(r: number, deg: number, w: number, dir: 1 | -1, from = 0, to = 1) {
  const steps = Math.max(3, Math.round((deg * (to - from)) / 5));
  const out: string[] = [];
  const back: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps;
    const half = (w / 2) * (1 - t) ** 0.8;
    const [ox, oy] = pt(r + half, -dir * deg * t);
    const [ix, iy] = pt(r - half, -dir * deg * t);
    out.push(`${f(ox)} ${f(oy)}`);
    back.push(`${f(ix)} ${f(iy)}`);
  }
  return `M${out.join("L")}L${back.reverse().join("L")}Z`;
}

/** The same grains every time, so nothing jumps when the orb is drawn again. */
function grains(n: number, seed: number) {
  let x = seed;
  const rand = () => (x = (x * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: n }, () => ({ t: rand(), off: rand() * 2 - 1, size: rand(), glow: rand() }));
}
const DUST = grains(54, 91);
/** A color between two: `t` from 0 to 1. */
const mix = (a: string, b: string, t: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("")}`;
const STARS = grains(11, 37);
const SPARKS = grains(13, 53);

/** [near the moonlet, further back] per trail with a color of its own. */
const COLORS: Record<ThemeName, Partial<Record<TrailId, readonly string[]>>> = {
  dark: { comet: ["#E3F5FF", "#79C4FF", "#3F82FF"], aurora: ["#8FEBDD", "#6FA8FF", "#A78BFF"], nebula: ["#C7A6FF", "#8C9BFF", "#E79BE0"], eclipse: ["#FFFFFF", "#B9C2D4"], year: ["#9BEFE0", "#7FC4FF", "#9C9BFF", "#CF9CFF", "#F2A2DC"] },
  light: { comet: ["#1C86D8", "#2A6FE0", "#3450D6"], aurora: ["#0F9C8C", "#2F6FD6", "#6B48D8"], nebula: ["#7A4FD0", "#4C5BC9", "#B04AA6"], eclipse: ["#2A3040", "#6B7488"], year: ["#0F9C8C", "#2576C9", "#5551CF", "#8A45C9", "#B9418F"] },
};

/** What a trail's dust and dots are made of, for the moment it's earned. */
export const trailColors = (id: TrailId, theme: ThemeName): readonly string[] => COLORS[theme][id] ?? [...STATUS[theme].working].slice(0, 2);

interface TrailProps {
  id: TrailId;
  r: number;
  moon: number;
  clockwise: boolean;
  /** For the gradients' names: unique on the page. */
  gid: string;
  theme: ThemeName;
  /** Room behind this moonlet before the next one (degrees). */
  room?: number;
}

/** The gradients the trails of one orbit share. */
export function TrailDefs({ id, r, moon, clockwise, gid, theme, room = 360 }: TrailProps) {
  const dir = clockwise ? 1 : -1;
  const ink = STATUS[theme].working[1];
  const colors = COLORS[theme][id];
  const deg = Math.min(LENGTH[id], room);
  const [tx, ty] = pt(r, -dir * Math.min(deg, 150));
  const stops = colors ?? [ink];
  return (
    <defs>
      <linearGradient id={`${gid}-tr`} gradientUnits="userSpaceOnUse" x1={f(tx)} y1={f(ty)} x2="24" y2={f(24 - r)}>
        <stop offset="0" stopColor={stops.at(-1)} stopOpacity="0" />
        {stops.length > 1 && stops.slice(0, -1).reverse().map((c, i, all) => <stop key={c} offset={f(0.35 + (0.5 * i) / Math.max(1, all.length - 1))} stopColor={c} stopOpacity={f(0.55 + (0.3 * i) / Math.max(1, all.length - 1))} />)}
        <stop offset="1" stopColor={stops[0]} stopOpacity={colors ? 0.95 : 0.9} />
      </linearGradient>
      {id === "comet" && (
        <radialGradient id={`${gid}-co`}>
          <stop offset=".3" stopColor={stops[1]} stopOpacity=".62" />
          <stop offset="1" stopColor={stops[1]} stopOpacity="0" />
        </radialGradient>
      )}
      {id === "nebula" && (
        <radialGradient id={`${gid}-cl`}>
          <stop offset="0" stopColor={stops[0]} stopOpacity=".38" />
          <stop offset="1" stopColor={stops[1]} stopOpacity="0" />
        </radialGradient>
      )}
      {id === "eclipse" && (
        <radialGradient id={`${gid}-ec`} cx="24" cy={f(24 - r)} r={f(moon * 2.1)} gradientUnits="userSpaceOnUse">
          <stop offset=".5" stopColor={stops[0]} stopOpacity="0" />
          <stop offset=".62" stopColor={stops[0]} stopOpacity=".9" />
          <stop offset=".72" stopColor={stops[1]} stopOpacity=".35" />
          <stop offset="1" stopColor={stops[1]} stopOpacity="0" />
        </radialGradient>
      )}
    </defs>
  );
}

/** How far behind its moonlet a trail reaches (degrees). */
const LENGTH: Record<TrailId, number> = { moonlight: 60, comet: 118, moondust: 100, twin: 84, aurora: 130, nebula: 110, eclipse: 140, year: 250 };

/** One moonlet's trail. */
export function Trail({ id, r, moon, clockwise, gid, theme, room = 360 }: TrailProps) {
  const dir = clockwise ? 1 : -1;
  const ink = STATUS[theme].working[1];
  const deg = Math.min(LENGTH[id], room);
  const fill = `url(#${gid}-tr)`;
  const line = (radius: number, length: number, w: number) => <path d={arc(radius, -dir * length, 0)} fill="none" stroke={fill} strokeWidth={f(w)} strokeLinecap="round" />;
  const dots = (set: typeof DUST, spread: number, size: (g: (typeof DUST)[number]) => number, color: (t: number) => string, from = 0.04) =>
    set.map((g, i) => {
      const t = from + g.t * (1 - from);
      // Further back they're sparser, smaller and fainter, and drift wider.
      const [x, y] = pt(r + g.off * spread * (0.35 + t), -dir * deg * t ** 1.25);
      return <circle key={i} cx={f(x)} cy={f(y)} r={f(size(g) * (1 - 0.55 * t))} fill={color(t)} opacity={f((1 - t) ** 0.9 * (0.5 + 0.5 * g.glow))} />;
    });

  switch (id) {
    case "comet":
      return (
        <>
          <circle cx="24" cy={f(24 - r)} r={f(moon * 2)} fill={`url(#${gid}-co)`} />
          <path d={taper(r, deg, moon * 1.75, dir)} fill={fill} opacity=".4" />
          <path d={taper(r, deg * 0.94, moon * 0.95, dir)} fill={fill} />
          {dots(SPARKS, moon * 1.15, (g) => 0.26 + g.size * 0.34, (t) => COLORS[theme].comet![t < 0.4 ? 0 : 1], 0.16)}
        </>
      );
    case "moondust":
      return <>{dots(DUST, moon * 0.8, (g) => 0.34 + g.size * 0.5, () => ink, 0.07)}</>;
    case "twin":
      return (
        <>
          {line(r + moon * 0.62, deg, 0.55)}
          {line(r - moon * 0.62, deg * 0.86, 0.55)}
        </>
      );
    case "aurora":
      return (
        <>
          <path d={taper(r, deg, moon * 2.3, dir)} fill={fill} opacity=".38" />
          <path d={taper(r, deg * 0.94, moon * 1.25, dir)} fill={fill} />
        </>
      );
    case "nebula":
      return (
        <>
          {[0.1, 0.3, 0.52, 0.74].map((t, i) => {
            const [x, y] = pt(r + (i % 2 ? -0.35 : 0.35) * moon, -dir * deg * t);
            return <circle key={t} cx={f(x)} cy={f(y)} r={f(moon * (1.75 - t * 0.9))} fill={`url(#${gid}-cl)`} />;
          })}
          <path d={taper(r, deg * 0.8, moon * 0.8, dir)} fill={fill} opacity=".75" />
          {dots(STARS, moon * 0.9, (g) => 0.2 + g.size * 0.26, () => (theme === "dark" ? "#FFFFFF" : COLORS.light.nebula![0]), 0.12)}
        </>
      );
    case "eclipse":
      return (
        <>
          <path d={taper(r, deg, moon * 1.15, dir)} fill={fill} opacity=".85" />
          <circle cx="24" cy={f(24 - r)} r={f(moon * 2.1)} fill={`url(#${gid}-ec)`} />
        </>
      );
    case "year": {
      const colors = COLORS[theme].year!;
      const n = Math.max(10, Math.round(deg / 5));
      // Solid pieces that overlap a little, each a shade on from the one before: no seams, and it thins away.
      return (
        <g opacity=".92">
          {Array.from({ length: n }, (_, k) => {
            const i = n - 1 - k;
            const at = (i / Math.max(1, n - 1)) * (colors.length - 1);
            const c = Math.min(colors.length - 2, Math.floor(at));
            return <path key={i} d={taper(r, deg, moon * 1.25, dir, i / n, Math.min(1, (i + 1.6) / n))} fill={mix(colors[c], colors[c + 1], at - c)} />;
          })}
        </g>
      );
    }
    default:
      return line(r, deg, moon * 0.8);
  }
}

/** A trail on a little orbit of its own, to look at and pick. */
export function TrailThumb({ id, theme, size = 44 }: { id: TrailId; theme: ThemeName; size?: number }) {
  const S = STATUS[theme].working;
  const gid = `th-${id}-${theme}`;
  const props = { id, r: 14.5, moon: 2.9, clockwise: true, gid, theme };
  return (
    <svg className="tr-thumb" width={size} height={size} viewBox="3 3 42 42" aria-hidden="true">
      <defs>
        <radialGradient id={`${gid}-m`} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor={S[0]} />
          <stop offset="1" stopColor={S[1]} />
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="14.5" fill="none" stroke="currentColor" strokeOpacity=".16" strokeWidth="1" />
      <TrailDefs {...props} />
      <Trail {...props} />
      <circle cx="24" cy="9.5" r="2.9" fill={`url(#${gid}-m)`} />
    </svg>
  );
}

/** Your orb, large, with a trail on: each orbit turns for a while when the trail changes, then rests. */
export function TrailStage({ id, theme, size = 188 }: { id: TrailId; theme: ThemeName; size?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const S = STATUS[theme].working, t = ORB[theme];
  const gid = `st-${theme}`;
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Whole turns only: each orbit ends where it started, so nothing jumps when the spin stops.
    const spins = [...(ref.current?.querySelectorAll<SVGGElement>(".ts-turn") ?? [])].map((g, i) =>
      g.animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${i ? -360 : 720}deg)` }], { duration: 7_000, easing: "cubic-bezier(.25,.1,.3,1)" }),
    );
    return () => spins.forEach((a) => a.cancel());
  }, [id]);
  const lane = (r: number, clockwise: boolean, at: number, n: number, moons: number[]) => {
    const props = { id, r, moon: 2.4, clockwise, gid: `${gid}${n}`, theme, room: 360 / moons.length - 20 };
    return (
      <g style={{ transform: `rotate(${at}deg)`, transformOrigin: "24px 24px" }}>
        <TrailDefs {...props} />
        <g className="ts-turn">
          {moons.map((deg) => (
            <g key={deg} transform={`rotate(${deg} 24 24)`}>
              <Trail {...props} />
              <circle cx="24" cy={24 - r} r="2.4" fill={`url(#${gid}-m)`} />
            </g>
          ))}
        </g>
      </g>
    );
  };
  return (
    <svg ref={ref} className="trail-mark" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <radialGradient id={`${gid}-b`} cx="34%" cy="24%" r="86%">
          <stop offset="0" stopColor={t.b0} />
          <stop offset=".52" stopColor={t.b1} />
          <stop offset="1" stopColor={t.b2} />
        </radialGradient>
        <radialGradient id={`${gid}-m`} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor={S[0]} />
          <stop offset="1" stopColor={S[1]} />
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="23.4" fill={`url(#${gid}-b)`} stroke="currentColor" strokeOpacity=".14" strokeWidth=".4" />
      {[10.6, 17.6].map((r) => (
        <circle key={r} cx="24" cy="24" r={r} fill="none" stroke={t.track} strokeWidth=".9" />
      ))}
      <circle cx="24" cy="24" r="3" fill={`url(#${gid}-m)`} />
      {lane(10.6, true, 60, 1, [0, 180])}
      {lane(17.6, false, 200, 2, [0])}
    </svg>
  );
}
