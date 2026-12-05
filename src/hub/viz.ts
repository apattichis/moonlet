/**
 * The hub's pictures, drawn as SVG strings (orbs, moons, rings) or straight
 * into an element (charts). Every value that comes from your data goes
 * through `esc` before it lands in markup.
 */
import claudeLogo from "../assets/brands/claude.svg";
import codexLogo from "../assets/brands/codex.png";
import cursorLogo from "../assets/brands/grok-build.png";
import { clockwise, orbitLayout } from "../orbits";
import { LOW_USAGE } from "../theme";
import type { AgentId } from "../types";
import { isNight } from "./model";

export const CLAUDE = claudeLogo;
export const CODEX = codexLogo;
/** Each agent's own mark (see src/assets/brands/NOTICE.md). */
export const LOGO: Record<AgentId, string> = { claude: claudeLogo, codex: codexLogo, cursor: cursorLogo };

/** "12am", "9am", "12pm", "10pm". */
export const hourName = (i: number) => (i === 0 ? "12am" : i < 12 ? `${i}am` : i === 12 ? "12pm" : `${i - 12}pm`);

export const f2 = (n: number) => n.toFixed(2);
export const esc = (s: string | number) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/**
 * Your data inside a `data-tip` attribute. The attribute is decoded once when the page reads it
 * and the tooltip is drawn as markup, so the value is escaped twice to end up as plain text.
 */
export const tipText = (s: string) => esc(esc(s));
export const hm = (h: number) => {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};
const hhmm = (h: number) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
export const icon = (id: string, s = 16) => `<svg width="${s}" height="${s}" aria-hidden="true"><use href="#${id}"/></svg>`;

let uid = 0;
let seed = 11;
/** Pseudo-random numbers from a fixed seed, for decoration drawn once (stars, the shelf). */
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** The same number in [0, 1) every time for the same inputs, for decoration that's redrawn. */
const noise = (a: number, b: number) => {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export function smooth(pts: [number, number][]) {
  let d = `M${f2(pts[0][0])} ${f2(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += `C${f2(p1[0] + (p2[0] - p0[0]) / 6)} ${f2(p1[1] + (p2[1] - p0[1]) / 6)} ${f2(p2[0] - (p3[0] - p1[0]) / 6)} ${f2(p2[1] - (p3[1] - p1[1]) / 6)} ${f2(p2[0])} ${f2(p2[1])}`;
  }
  return d;
}

/** A few faint stars, `top`% down at most and from `from`% across (to keep them clear of text on the left). */
export const stars = (n: number, top = 60, from = 0) =>
  `<div class="stars">${Array.from({ length: n }, () => `<i style="left:${f2(from + rnd() * (100 - from))}%;top:${f2(rnd() * top)}%;animation-delay:${f2(rnd() * 4)}s;opacity:${f2(0.2 + rnd() * 0.5)}"></i>`).join("")}</div>`;

/** One orbit of a pictured orb: plan usage left (0 to 1; null for no arc) and the sessions circling it. */
interface Track {
  left: number | null;
  moons: number;
}

interface OrbLook {
  theme?: "dark" | "light";
  /** Sessions waiting for you; shown as the amber center and a moonlet stopped at the top. */
  count?: number;
  /** The orbits, inner to outer (Claude Code, Codex, Cursor, for the agents shown). */
  tracks?: Track[];
}

/** A decorative orb: three agents at work. */
const SAMPLE_TRACKS: Track[] = [
  { left: 0.62, moons: 2 },
  { left: 0.8, moons: 1 },
  { left: null, moons: 1 },
];

/** One layer of a picture drawn on the orb's 48-unit grid. */
const layer = (size: number, content: string) => `<svg class="orb-layer" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">${content}</svg>`;

/** Moonlets on one track, on a layer of their own that turns as a whole (the compositor rotates it; nothing is redrawn). */
function turning(size: number, id: string, r: number, moon: number, n: number, start: number, rev: boolean) {
  if (!n) return "";
  const glow = `<radialGradient id="${id}g"><stop offset="0" stop-color="var(--pearl-glow)"/><stop offset="1" stop-color="var(--pearl-glow)" stop-opacity="0"/></radialGradient>`;
  const body = `<radialGradient id="${id}w" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="var(--pearl-a)"/><stop offset="1" stop-color="var(--pearl-b)"/></radialGradient>`;
  const moons = Array.from({ length: n }, (_, i) => `<g transform="rotate(${f2(start + (i * 360) / n)} 24 24)"><circle cx="24" cy="${24 - r}" r="${f2(moon * 1.75)}" fill="url(#${id}g)"/><circle cx="24" cy="${24 - r}" r="${moon}" fill="url(#${id}w)"/></g>`).join("");
  return `<span class="spin-layer${rev ? " rev" : ""}">${layer(size, `<defs>${glow}${body}</defs>${moons}`)}</span>`;
}

/** The orb as a picture, matching the desktop widget: the body, the turning moonlets, then the center on top. */
export function orb(size: number, { theme = "dark", count = 0, tracks = SAMPLE_TRACKS }: OrbLook = {}) {
  const { radii, moon: mr } = orbitLayout(tracks.length);
  const d = theme === "dark";
  const b = d ? ["#3B3E47", "#17181C", "#07080A"] : ["#FFFFFF", "#F2F3F6", "#D3D7DF"];
  const tr = d ? "rgba(255,255,255,.075)" : "rgba(16,24,40,.1)", ember = d ? "#FF8A70" : "#CC4A2F";
  const pt = (r: number, a: number) => {
    const t = ((a - 90) * Math.PI) / 180;
    return [24 + r * Math.cos(t), 24 + r * Math.sin(t)];
  };
  const arc = (r: number, a1: number) => {
    const [x0, y0] = pt(r, 0), [x1, y1] = pt(r, a1);
    return `M${f2(x0)} ${f2(y0)}A${r} ${r} 0 ${a1 > 180 ? 1 : 0} 1 ${f2(x1)} ${f2(y1)}`;
  };
  const id = "o" + uid++;
  const base = `<defs>
    <radialGradient id="${id}b" cx="34%" cy="24%" r="86%"><stop offset="0" stop-color="${b[0]}"/><stop offset=".52" stop-color="${b[1]}"/><stop offset="1" stop-color="${b[2]}"/></radialGradient>
    <radialGradient id="${id}s"><stop offset="0" stop-color="#fff" stop-opacity="${d ? 0.2 : 0.7}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
    <circle cx="24" cy="24" r="23.6" fill="url(#${id}b)"/><circle cx="24" cy="24" r="22.5" fill="none" stroke="${d ? "rgba(0,0,0,.38)" : "rgba(16,24,40,.06)"}" stroke-width="1.6"/>
    <ellipse cx="17.5" cy="12.5" rx="11" ry="6.2" transform="rotate(-32 17.5 12.5)" fill="url(#${id}s)"/>
    ${tracks
      .map((t, i) => {
        // As on the desktop orb: a plan's limit shows only once it runs low, as a coral orbit and what's left.
        const low = t.left != null && t.left < LOW_USAGE / 100;
        const ring = `<circle cx="24" cy="24" r="${radii[i]}" fill="none" stroke="${low ? ember : tr}" stroke-opacity="${low ? 0.28 : 1}" stroke-width=".9"/>`;
        return ring + (low && t.left! > 0.005 ? `<path d="${arc(radii[i], t.left! * 359)}" fill="none" stroke="${ember}" stroke-opacity=".85" stroke-width="1.2" stroke-linecap="round"/>` : "");
      })
      .join("")}`;
  // A waiting session stops at the top of the outermost orbit in this picture.
  const top0 = 24 - (radii[radii.length - 1] ?? 17.6);
  const top = `<defs>
    <radialGradient id="${id}a" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#FFE3AA"/><stop offset="1" stop-color="#F5A524"/></radialGradient>
    <radialGradient id="${id}h"><stop offset="0" stop-color="#F5A524" stop-opacity=".45"/><stop offset="1" stop-color="#F5A524" stop-opacity="0"/></radialGradient>
    <radialGradient id="${id}p" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="${d ? "#fff" : "#4A5160"}"/><stop offset="1" stop-color="${d ? "#B7BFCD" : "#171A21"}"/></radialGradient></defs>
    ${count ? `<circle cx="24" cy="${top0}" r="${f2(mr * 1.75)}" fill="url(#${id}h)"/><circle cx="24" cy="${top0}" r="${mr}" fill="url(#${id}a)"/><circle cx="24" cy="24" r="5.6" fill="url(#${id}a)"/><text x="24" y="24.35" text-anchor="middle" dominant-baseline="central" font-size="7.2" font-weight="720" fill="#3A2600" font-family="Mona Sans Variable, Mona Sans">${count}</text>` : `<circle cx="24" cy="24" r="3.3" fill="url(#${id}p)"/>`}`;
  const moving = tracks.map((t, i) => turning(size, `${id}m${i}`, radii[i], mr, t.moons, 40 + i * 80, !clockwise(i))).join("");
  return `<span class="orb-art" style="width:${size}px;height:${size}px;box-shadow:0 8px 20px -8px rgba(0,0,0,${d ? 0.5 : 0.2})">${layer(size, base)}${moving}${layer(size, top)}</span>`;
}

const dayLabel = (ago: number) => {
  const d = new Date();
  d.setDate(d.getDate() - ago);
  return ago === 0 ? "Today" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
};
const moonTip = (hours: number, ago: number) =>
  `<b>${dayLabel(ago)}</b><br><span class='t3'>${hours ? hours.toFixed(1) + "h of agent work" : "No agent work"}</span>`;
const shadePath = (f: number) => `M12 1A11 11 0 0 0 12 23A${f2(11 * Math.abs(1 - 2 * f))} 11 0 0 ${f < 0.5 ? 0 : 1} 12 1Z`;

/**
 * A real moon: lit surface with limb darkening, the near side's maria and bright
 * craters, surface grain, a soft terminator and earthshine. Fullness = how much
 * work that day. Today's moon wears an eclipse corona.
 */
export function moonPhase(hours: number, ago: number, size = 26, still = false) {
  const f = Math.min(1, hours / 6.5), today = ago === 0;
  const shade = f >= 0.985 ? "" : `<g clip-path="url(#m-clip)"><path d="${shadePath(f)}" style="fill:var(--m-shade);fill-opacity:var(--m-shade-o)" filter="url(#m-soft)"/></g>`;
  return `<svg class="moon${today ? " today" : ""}" width="${size}" height="${size}" viewBox="0 0 24 24" data-tip="${moonTip(hours, ago)}"${today ? " data-today" : ""} style="overflow:visible;${still ? "animation:none;" : ""}animation-delay:${f2(noise(ago, size) * 0.3 + 0.1)}s">
    ${today ? `<circle class="corona" cx="12" cy="12" r="12.3" fill="none" style="stroke:var(--corona);stroke-opacity:var(--co-a,.6)" stroke-width="1.8" filter="url(#m-soft)"/>` : ""}
    <circle cx="12" cy="12" r="11" fill="url(#m-surf)"/><use href="#m-face"/>${shade}
    <circle cx="12" cy="12" r="10.7" fill="none" style="stroke:var(--m-rim)" stroke-width=".6"/></svg>`;
}

/** Plan limits on two tracks, like the orb: outer = this 5-hour window, inner = this week. Null: not reported. */
export function ring(logo: string, now: number | null, week: number | null) {
  const c = 26;
  const arc = (r: number, f: number | null, w: number, o: number) => {
    const C = 2 * Math.PI * r;
    const track = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--track)" stroke-width="${w}"/>`;
    if (f === null || f <= 0) return track;
    return `${track}<circle class="draw" cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${f * 100 < LOW_USAGE ? "var(--ember)" : "var(--moon)"}" stroke-opacity="${o}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${f2(C * f)} ${f2(C)}" transform="rotate(-90 ${c} ${c})"/>`;
  };
  return `<span class="ring"><svg width="52" height="52" viewBox="0 0 52 52">${arc(24, now, 3, 0.9)}${arc(18.5, week, 2, 0.45)}</svg><img class="mono" src="${logo}" alt=""></span>`;
}

/** One agent's own track from the orb: working moonlets circle, a waiting one stops at the top. */
export function agentOrbit(n: number, waiting: boolean, size = 64) {
  const id = "ao" + uid++, r = 15;
  const tracks = `<circle cx="24" cy="24" r="${r}" fill="none" stroke="var(--agent)" stroke-opacity=".35" stroke-width="1"/><circle cx="24" cy="24" r="${r + 6}" fill="none" stroke="var(--hair)" stroke-width=".6"/>`;
  const top = `<defs>
    <radialGradient id="${id}a" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#FFE3AA"/><stop offset="1" stop-color="#F5A524"/></radialGradient>
    <radialGradient id="${id}h"><stop offset="0" stop-color="#F5A524" stop-opacity=".5"/><stop offset="1" stop-color="#F5A524" stop-opacity="0"/></radialGradient></defs>
    ${waiting ? `<circle cx="24" cy="${24 - r}" r="4.8" fill="url(#${id}h)"/><circle cx="24" cy="${24 - r}" r="2.6" fill="url(#${id}a)"/>` : ""}
    <circle cx="24" cy="24" r="5" fill="var(--agent)" fill-opacity=".9"/><circle cx="22.6" cy="22.6" r="1.6" fill="#fff" fill-opacity=".45"/>`;
  return `<span class="orb-art ag-orbit" style="width:${size}px;height:${size}px">${layer(size, tracks)}${turning(size, `${id}m`, r, 2.4, n, 30, false)}${layer(size, top)}</span>`;
}

/* ------------------------------------------------------------------ charts drawn into an element */

const PULSE_STEP = 20_000;
/** Room above the busiest point, and between the resting line and the tile's bottom edge (px). */
const PULSE_TOP = 14, PULSE_BASE = 20;
const wholeNumber = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

/**
 * Tokens a minute as a line drawn by its own head, like a pen: the head eases to each new number and the line is
 * the path it leaves behind, so the two can never disagree. History from before the hub opened (or while it was
 * hidden) comes from the core's samples on its fixed 20-second clock (`at` is the latest). `count` shows the head's
 * value, so the big number and the head move together. The head's outer edge lines up with the tile's content edge
 * (24px in), the same edge the orb above it sits on.
 */
export function makePulse(el: HTMLElement, count: HTMLElement | null) {
  const id = "lp" + uid++, H = 96;
  const HEAD = 3.25, INSET = 24 + HEAD;
  /** How often the head leaves a point behind (ms): 4 seconds is about 5px, smooth under the curve. */
  const TRAIL_EVERY = 4_000;
  /** The smallest change worth drawing (px): what one settled step moves, ten steps a second at about a pixel a second. */
  const STEP = 0.1;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** A value on its way somewhere: where it's going, and where it's drawn now. */
  type Eased = { to: number; at: number };
  /** Where the head has been: (time, value), oldest first. */
  let trail: { t: number; v: number }[] = [];
  const head: Eased = { to: 0, at: 0 };
  const top: Eased = { to: 230, at: 230 };
  /** The line rises out of the baseline when the hub first draws it. */
  const grow: Eased = { to: 1, at: still ? 1 : 0 };
  let span = 35 * PULSE_STEP;
  let W = 0, area: SVGPathElement, line: SVGPathElement, glow: SVGCircleElement, dot: SVGCircleElement;
  /** The next frame asked for, or the timer waiting for the next settled step: either means the line is running. */
  let frame = 0, wait = 0, drawnAt = 0, seeded = false;
  const running = () => frame !== 0 || wait !== 0;

  const build = () => {
    W = Math.round(el.clientWidth);
    if (!W) return false;
    const end = W - INSET, f = (x: number) => f2(Math.max(0, Math.min(1, x / W)));
    // The line is bright where there's work and a faint hairline at rest (its colour fades toward the baseline),
    // and enters from the left out of nothing. The shading under it dissolves just before the head, and the head
    // sits on the line's end with nothing between them, its light a soft falloff rather than a disc.
    el.innerHTML = `<svg width="${W}" height="${H}"><defs>
      <linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--pearl)" stop-opacity=".14"/><stop offset="1" stop-color="var(--pearl)" stop-opacity="0"/></linearGradient>
      <linearGradient id="${id}s" gradientUnits="userSpaceOnUse" x1="0" y1="${PULSE_TOP}" x2="0" y2="${H - PULSE_BASE}"><stop offset="0" stop-color="var(--pearl)" stop-opacity=".95"/><stop offset=".75" stop-color="var(--pearl)" stop-opacity=".6"/><stop offset="1" stop-color="var(--pearl)" stop-opacity=".22"/></linearGradient>
      <linearGradient id="${id}l" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".22" stop-color="#fff"/></linearGradient>
      <linearGradient id="${id}r" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".22" stop-color="#fff"/><stop offset="${f(end - 72)}" stop-color="#fff"/><stop offset="${f(end - 6)}" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <radialGradient id="${id}g"><stop offset="0" stop-color="var(--pearl)" stop-opacity=".55"/><stop offset=".35" stop-color="var(--pearl)" stop-opacity=".18"/><stop offset="1" stop-color="var(--pearl)" stop-opacity="0"/></radialGradient>
      <mask id="${id}ml" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}l)"/></mask>
      <mask id="${id}mr" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}r)"/></mask></defs>
      <path fill="url(#${id}a)" mask="url(#${id}mr)"/><path fill="none" stroke="url(#${id}s)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" mask="url(#${id}ml)"/>
      <circle r="12" fill="url(#${id}g)"/><circle r="${HEAD}" fill="var(--pearl)"/></svg>`;
    drawn = null;
    [area, line] = el.querySelectorAll("path");
    [glow, dot] = el.querySelectorAll("circle");
    return true;
  };

  /** What the line was last drawn from, so a frame that would move nothing by a visible amount is skipped. */
  let drawn: { hy: number; scale: number; now: number; trail: typeof trail; n: number } | null = null;

  /** `force`: draw even if nothing moved by `STEP` (a settled step, a new size, new numbers while still). */
  const paint = (force = true) => {
    if (!W && !build()) return;
    const now = Date.now(), end = W - INSET, rise = H - PULSE_BASE - PULSE_TOP;
    const ys = (v: number) => H - PULSE_BASE - ((v * grow.at) / top.at) * rise;
    const hy = ys(head.at);
    if (count) {
      const text = wholeNumber.format(head.at * grow.at);
      if (count.textContent !== text) count.textContent = text;
    }
    // The head, the scale (which moves every point, none by more than the tallest one does) and the drift to the left:
    // when none of them has moved a tenth of a pixel since the last drawing, this one would look the same.
    const scale = grow.at / top.at;
    if (
      !force &&
      drawn &&
      drawn.trail === trail &&
      drawn.n === trail.length &&
      Math.abs(hy - drawn.hy) < STEP &&
      Math.abs(scale - drawn.scale) * top.at * rise < STEP &&
      ((now - drawn.now) / span) * end < STEP
    )
      return;
    drawn = { hy, scale, now, trail, n: trail.length };
    const pts: [number, number][] = [];
    for (const p of trail) {
      const x = end - ((now - p.t) / span) * end;
      if (x < end - 0.5) pts.push([x, ys(p.v)]);
    }
    pts.push([end, hy]);
    if (pts[0][0] > 0) pts.unshift([Math.min(0, pts[0][0] - 24), pts[0][1]]); // run off the left edge, never stop short
    const d = smooth(pts);
    line.setAttribute("d", d);
    // The shading closes on the resting line, so where nothing happens there's no band under it.
    const floor = H - PULSE_BASE;
    area.setAttribute("d", `${d}L${f2(end)} ${floor}L${f2(pts[0][0])} ${floor}Z`);
    for (const c of [glow, dot]) {
      c.setAttribute("cx", f2(end));
      c.setAttribute("cy", f2(hy));
    }
  };

  const ease = (e: Eased, k: number, near = 0.5) => {
    e.at += (e.to - e.at) * k;
    if (Math.abs(e.to - e.at) < near) e.at = e.to;
  };
  /** The head leaves a point where it is now; points older than the window (and one beyond it) go. */
  const leave = (now: number) => {
    trail.push({ t: now, v: head.at });
    trail = trail.filter((p) => p.t >= now - span - 2 * PULSE_STEP);
    top.to = Math.max(200, head.to, ...trail.map((p) => p.v)) * 1.15;
  };
  const settled = () => head.at === head.to && top.at === top.to && grow.at === grow.to;
  const flat = () => head.to === 0 && trail.every((p) => p.v === 0);

  const tick = (t: number) => {
    frame = 0;
    if (!el.isConnected) return;
    const calm = settled();
    // While values travel, every frame. Settled, the glide is about a pixel a second: ten frames a second is plenty,
    // and the page sleeps in between instead of waking on every refresh only to wait.
    if (calm && t - drawnAt < 100) {
      wait = window.setTimeout(() => {
        wait = 0;
        frame = requestAnimationFrame(tick);
      }, 100 - (t - drawnAt));
      return;
    }
    const dt = Math.min(250, t - drawnAt);
    drawnAt = t;
    ease(head, 1 - Math.exp(-dt / 1100));
    ease(top, 1 - Math.exp(-dt / 900));
    ease(grow, 1 - Math.exp(-dt / 420), 0.002);
    const now = Date.now();
    if (now - (trail.at(-1)?.t ?? 0) >= TRAIL_EVERY) leave(now);
    // Settled steps always draw (their rhythm is the glide's); a moving line draws when something moved visibly.
    paint(calm);
    // A flat line at rest has nothing to show moving: stop until new numbers arrive.
    if (!(calm && flat())) frame = requestAnimationFrame(tick);
  };

  return {
    /** The tile changed width: rebuild at the new size. */
    draw: () => {
      W = 0;
      paint();
    },
    stop: () => {
      cancelAnimationFrame(frame);
      clearTimeout(wait);
    },
    /** New numbers: samples every 20 seconds ending at `at`, then the rate right now. */
    set: (values: number[], at = Date.now() - (Date.now() % PULSE_STEP)) => {
      const real = values.length > 1;
      const vals = real ? values : [0, 0];
      const n = vals.length, now = Date.now();
      if (real) span = (n - 1) * PULSE_STEP;
      // The head's own path is the line while the hub is watching. With no fresh path (just opened, back from
      // hidden, or resting with nothing drawn), the core's samples are the history and the head starts from there.
      // The hub's placeholder before the first numbers arrive is no history at all.
      if (!real) {
        // Nothing to draw from yet: a still, resting line, and no head running about to leave a trail.
        trail = [];
        head.to = head.at = 0;
        paint();
        return;
      } else if (!seeded || !trail.length || now - trail[trail.length - 1].t > PULSE_STEP) {
        seeded = true;
        trail = vals.slice(0, -1).map((v, i) => ({ t: at - (n - 2 - i) * PULSE_STEP, v }));
        if (!running()) head.at = grow.at < 1 ? vals[n - 1] : (vals[n - 2] ?? 0);
      } else if (now - trail[trail.length - 1].t >= 500) {
        leave(now); // mark where the head was, so a new number bends the line from here, not from back there
      }
      head.to = vals[n - 1];
      top.to = Math.max(200, head.to, ...trail.map((p) => p.v)) * 1.15;
      if (grow.at < 1 && !running()) top.at = top.to;
      if (still) {
        head.at = head.to;
        top.at = top.to;
        paint();
      } else if (wait) {
        // Resting between settled steps: the new number starts moving on the very next frame, as it always has.
        clearTimeout(wait);
        wait = 0;
        frame = requestAnimationFrame(tick);
      } else if (!frame) {
        drawnAt = performance.now() - 16;
        frame = requestAnimationFrame(tick);
      }
    },
  };
}

/** One agent's hours a day, stacked in the week chart (bottom first). */
export interface Series {
  name: string;
  color: string;
  values: number[];
}

/** This week by agent: stacked bars with hover detail. */
export function weekChart(el: HTMLElement, days: string[], series: Series[], animate: boolean) {
  const W = Math.round(el.clientWidth);
  if (!W) return;
  const sum = (i: number) => series.reduce((s, x) => s + x.values[i], 0);
  // Agents run side by side, so a day can hold more than 24 agent hours: the scale follows the busiest day.
  const peak = Math.max(...days.map((_, i) => sum(i)));
  const max = Math.max(4, Math.ceil(peak / 4) * 4);
  const H = 150, pl = 26, pb = 22, bw = 22, gap = 2;
  const band = (W - pl) / 7, ys = (v: number) => H - pb - (v / max) * (H - pb - 18);
  const grid = [0, max / 2, max].map((t) => `<line x1="${pl}" x2="${W}" y1="${f2(ys(t))}" y2="${f2(ys(t))}" stroke="var(--hair)"/><text x="${pl - 8}" y="${f2(ys(t))}" dy="4" text-anchor="end" font-size="10.5" fill="var(--text-3)">${t}h</text>`).join("");
  const col = (x: number, y0: number, y1: number, fill: string, round: boolean) => {
    const h = y0 - y1;
    if (h <= 0) return "";
    if (!round) return `<rect x="${f2(x)}" y="${f2(y1)}" width="${bw}" height="${f2(h)}" fill="${fill}"/>`;
    const r = Math.min(4, h);
    return `<path d="M${f2(x)} ${f2(y0)}V${f2(y1 + r)}Q${f2(x)} ${f2(y1)} ${f2(x + r)} ${f2(y1)}H${f2(x + bw - r)}Q${f2(x + bw)} ${f2(y1)} ${f2(x + bw)} ${f2(y1 + r)}V${f2(y0)}Z" fill="${fill}"/>`;
  };
  let bars = "", labels = "", hits = "";
  days.forEach((d, i) => {
    const x = pl + band * i + (band - bw) / 2, total = sum(i), top = ys(total), today = i === 6;
    const parts = series.filter((s) => s.values[i] > 0);
    const tip = `<b>${esc(d)}, ${total.toFixed(1)}h</b>` + parts.map((s) => `<br><i style='background:${s.color}'></i>${esc(s.name)} ${s.values[i].toFixed(1)}h`).join("");
    // Bottom up, a 2px gap between segments; only the top one is rounded.
    let below = 0, segs = "";
    parts.forEach((s, k) => {
      const y0 = ys(below) - (k > 0 ? gap : 0);
      below += s.values[i];
      segs += col(x, y0, ys(below), s.color, k === parts.length - 1);
    });
    bars += `<g style="opacity:${today ? 1 : 0.8}">${segs}</g>`;
    labels += `${total > 0 ? `<text x="${f2(x + bw / 2)}" y="${f2(top - 7)}" text-anchor="middle" font-size="10.5" fill="var(--text${today ? "" : "-3"})" font-weight="${today ? 600 : 400}">${total.toFixed(1)}</text>` : ""}<text x="${f2(x + bw / 2)}" y="${H - 4}" text-anchor="middle" font-size="10.5" fill="var(--text${today ? "" : "-3"})" font-weight="${today ? 600 : 400}">${esc(d)}</text>`;
    hits += `<rect x="${f2(pl + band * i)}" y="0" width="${f2(band)}" height="${H - pb}" fill="transparent" data-tip="${tip}"/>`;
  });
  el.innerHTML = `<svg width="${W}" height="${H}">${grid}<g style="transform-origin:0 ${H - pb}px;${animate ? "animation:rise .8s cubic-bezier(.2,.8,.2,1) both .3s" : ""}">${bars}</g>${labels}${hits}</svg>`;
}

/**
 * Where you sit among Claude Code developers by spend per active day: an
 * exponential curve with the published $13 mean (its 90th percentile, $29.9,
 * matches the published "90% under $30"), the top 10% shaded.
 */
export function curve(el: HTMLElement, you: number, mean = 13, p90 = 30) {
  const W = Math.round(el.clientWidth);
  if (!W) return;
  const max = Math.max(56, Math.ceil((you * 1.15) / 8) * 8);
  const H = VALUE_H, pb = 20, pdf = (x: number) => Math.exp(-x / mean);
  // Dollars on a scale that grows quickly then slowly, so the crowd near the average and a heavy day far out both have
  // room: the curve uses the whole width and no two labels meet.
  const k = mean / 2, span = Math.log1p(max / k);
  const xs = (x: number) => (Math.log1p(x / k) / span) * W, ys = (y: number) => H - pb - y * (H - pb - 10);
  const pts: [number, number][] = [];
  for (let i = 0; i <= 80; i++) {
    const x = k * Math.expm1((i / 80) * span);
    pts.push([xs(x), ys(pdf(x))]);
  }
  const line = smooth(pts), tail = pts.filter(([x]) => x >= xs(p90));
  // The crowd's marks sit under the baseline; yours sits above your point, so the two never meet.
  const mark = (x: number, label: string) => `<line x1="${f2(xs(x))}" x2="${f2(xs(x))}" y1="${f2(ys(pdf(x)))}" y2="${H - pb}" stroke="var(--text-3)" opacity=".6"/>
    <text x="${f2(xs(x))}" y="${H - 5}" text-anchor="middle" font-size="10.5" fill="var(--text-3)">${label}</text>`;
  const ux = xs(you), uy = ys(pdf(you)), floor = H - pb;
  const anchor = ux > W - 60 ? "end" : ux < 60 ? "start" : "middle";
  const lx = anchor === "end" ? Math.min(W, ux + 10) : anchor === "start" ? Math.max(0, ux - 10) : ux;
  const id = "cv" + uid++;
  // Light that fades toward the baseline, brighter in the top tenth, and a fine guide from your point down to it.
  el.innerHTML = `<svg width="${W}" height="${H}"><defs>
      <linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ion)" stop-opacity=".18"/><stop offset="1" stop-color="var(--ion)" stop-opacity="0"/></linearGradient>
      <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ion)" stop-opacity=".42"/><stop offset="1" stop-color="var(--ion)" stop-opacity=".06"/></linearGradient></defs>
    <path d="${line}L${W} ${floor}L0 ${floor}Z" fill="url(#${id}a)"/>
    <path d="${smooth(tail)}L${f2(xs(max))} ${floor}L${f2(xs(p90))} ${floor}Z" fill="url(#${id}b)"/>
    <path d="${line}" fill="none" stroke="var(--moon)" stroke-opacity=".6" stroke-width="1.5"/>
    <line x1="0" x2="${W}" y1="${floor}" y2="${floor}" stroke="var(--hair-2)"/>
    ${mark(mean, `$${mean} avg`)}${mark(p90, `$${p90}`)}
    <line x1="${f2(ux)}" x2="${f2(ux)}" y1="${f2(uy + 7)}" y2="${floor}" stroke="var(--ion)" stroke-opacity=".7" stroke-dasharray="2 3"/>
    <circle class="glow" cx="${f2(ux)}" cy="${f2(uy)}" r="10" fill="var(--ion)"/><circle cx="${f2(ux)}" cy="${f2(uy)}" r="4.5" fill="var(--ion)" stroke="var(--tile-b)" stroke-width="2"/>
    <text x="${f2(lx)}" y="${f2(uy - 16)}" text-anchor="${anchor}" font-size="11.5" font-weight="600" fill="var(--text)" ${HALO}>You, $${Math.round(you)}</text></svg>`;
}

/** Both Value charts share a height, so their baselines line up side by side. */
const VALUE_H = 128;
/** A label's edge in the tile's own colour, so it reads cleanly over a line or a glow. */
const HALO = `paint-order="stroke" stroke="var(--tile-b)" stroke-width="4" stroke-linejoin="round"`;

/** This month's agent work at API prices, day by day, climbing toward (and past) the dashed plan line (none when `plan` is 0). */
export function planChart(el: HTMLElement, daily: number[], plan: number) {
  const W = Math.round(el.clientWidth);
  if (!W) return;
  const value = daily.reduce((a, b) => a + b, 0);
  const H = VALUE_H, pb = 20, top = Math.max(value, plan) * 1.15 || 1;
  let c = 0;
  const pts: [number, number][] = [[0, 0]];
  daily.forEach((v, i) => {
    c += v;
    pts.push([i + 1, c]);
  });
  // The days so far fill the width, so early in the month the line isn't squeezed into a corner.
  const span = Math.max(1, daily.length);
  const xs = (d: number) => (d / span) * (W - 6), ys = (v: number) => H - pb - (v / top) * (H - pb - 12);
  const P = pts.map(([d, v]) => [xs(d), ys(v)] as [number, number]), line = smooth(P), [ex, ey] = P[P.length - 1], py = ys(plan);
  const i = pts.findIndex(([, v]) => v >= plan);
  const cross = i > 0 ? pts[i - 1][0] + (plan - pts[i - 1][1]) / (pts[i][1] - pts[i - 1][1]) : -1;
  const money = value >= 10 ? `$${Math.round(value).toLocaleString("en-US")}` : `$${value.toFixed(2)}`;
  const floor = H - pb, area = `${line}L${f2(ex)} ${floor}L0 ${floor}Z`, id = "pv" + uid++;
  const draw = `pathLength="1" style="stroke-dasharray:1;animation:dl 1.4s cubic-bezier(.3,.7,.2,1) both .3s"`;
  // Light that fades toward the baseline, brighter above the plan line (the work your plan got you for nothing more),
  // and a soft glow under the line itself.
  el.innerHTML = `<svg width="${W}" height="${H}"><defs>
      <linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ion)" stop-opacity=".22"/><stop offset="1" stop-color="var(--ion)" stop-opacity="0"/></linearGradient>
      <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ion)" stop-opacity=".5"/><stop offset="1" stop-color="var(--ion)" stop-opacity=".14"/></linearGradient>
      <clipPath id="${id}c"><rect x="0" y="0" width="${W}" height="${f2(Math.max(0, py))}"/></clipPath></defs>
    <path d="${area}" fill="url(#${id}a)"/>
    ${plan > 0 ? `<path d="${area}" fill="url(#${id}b)" clip-path="url(#${id}c)"/>` : ""}
    <line x1="0" x2="${W}" y1="${floor}" y2="${floor}" stroke="var(--hair-2)"/>
    ${plan > 0 ? `<line x1="0" x2="${W}" y1="${f2(py)}" y2="${f2(py)}" stroke="var(--text-3)" stroke-dasharray="2 3"/><text x="0" y="${f2(py - 7)}" font-size="10.5" fill="var(--text-3)" ${HALO}>Plan, $${plan}</text>` : ""}
    <path d="${line}" ${draw} fill="none" stroke="var(--ion)" stroke-width="7" stroke-opacity=".14" stroke-linecap="round"/>
    <path d="${line}" ${draw} fill="none" stroke="var(--ion)" stroke-width="2" stroke-linecap="round"/>
    ${plan > 0 && cross >= 0 ? `<circle cx="${f2(xs(cross))}" cy="${f2(py)}" r="3" fill="var(--text)" stroke="var(--tile-b)" stroke-width="2"/>` : ""}
    <circle class="glow" cx="${f2(ex)}" cy="${f2(ey)}" r="9" fill="var(--ion)"/><circle cx="${f2(ex)}" cy="${f2(ey)}" r="4" fill="var(--ion)" stroke="var(--tile-b)" stroke-width="2"/>
    <text x="${f2(ex + 4)}" y="${f2(ey - 15)}" text-anchor="end" font-size="11.5" font-weight="600" fill="var(--text)" ${HALO}>${money}</text></svg>`;
}

/** When your agents work: 24 hours, night in blue, the busiest hour marked. */
export function hoursChart(el: HTMLElement, byHour: number[]) {
  const W = Math.round(el.clientWidth);
  if (!W) return;
  const H = 150, pb = 20, gap = 3, bw = (W - gap * 23) / 24, total = byHour.reduce((a, b) => a + b, 0) || 1, max = Math.max(...byHour) || 1;
  const peak = byHour.indexOf(max), ys = (v: number) => H - pb - (v / (max * 1.1)) * (H - pb - 18);
  let bars = "";
  byHour.forEach((v, i) => {
    const x = i * (bw + gap), y = ys(v), h = H - pb - y, night = isNight(i), r = Math.min(3, h);
    const d = h <= 0 ? "" : `M${f2(x)} ${H - pb}V${f2(y + r)}Q${f2(x)} ${f2(y)} ${f2(x + r)} ${f2(y)}H${f2(x + bw - r)}Q${f2(x + bw)} ${f2(y)} ${f2(x + bw)} ${f2(y + r)}V${H - pb}Z`;
    bars += `<path d="${d}" fill="${night ? "var(--ion)" : "var(--moon)"}" opacity="${i === peak ? 1 : night ? 0.7 : 0.28}"/><rect x="${f2(x)}" y="0" width="${f2(bw + gap)}" height="${H - pb}" fill="transparent" data-tip="<b>${hourName(i)}</b><br><span class='t3'>${Math.round((v / total) * 100)}% of your agent work</span>"/>`;
  });
  const lab = [0, 6, 12, 18].map((i) => `<text x="${f2(i * (bw + gap))}" y="${H - 4}" font-size="10.5" fill="var(--text-3)">${hourName(i)}</text>`).join("");
  const sky = "sky" + uid++, px = peak * (bw + gap) + bw / 2;
  el.innerHTML = `<svg width="${W}" height="${H}"><defs><linearGradient id="${sky}" x1="0" x2="1"><stop offset="0" stop-color="var(--ion)" stop-opacity=".14"/><stop offset=".24" stop-color="var(--ion)" stop-opacity="0"/><stop offset=".8" stop-color="var(--ion)" stop-opacity="0"/><stop offset="1" stop-color="var(--ion)" stop-opacity=".14"/></linearGradient></defs>
    <rect x="0" y="0" width="${W}" height="${H - pb}" rx="8" fill="url(#${sky})"/><line x1="0" x2="${W}" y1="${H - pb}" y2="${H - pb}" stroke="var(--hair-2)"/>
    <g style="transform-origin:0 ${H - pb}px;animation:rise .8s cubic-bezier(.2,.8,.2,1) both .3s">${bars}</g>${lab}${peak < 0 ? "" : `<text x="${f2(px)}" y="${f2(ys(max) - 7)}" text-anchor="${peak < 1 ? "start" : peak > 22 ? "end" : "middle"}" font-size="10.5" font-weight="600" fill="var(--text)">${hourName(peak)}</text>`}</svg>`;
}

/** When one agent worked today: each hour's share of work on a 24-hour strip, with a mark at now. */
export function dayStrip(hours: number[]) {
  const n = new Date(), now = n.getHours() + n.getMinutes() / 60;
  const blocks = hours.map((h, i) => (h > 0 ? `<i style="left:${f2((i / 24) * 100)}%;width:${f2((Math.min(1, h) / 24) * 100)}%" data-tip="<b>${hhmm(i)} to ${hhmm((i + 1) % 24)}</b><br><span class='t3'>${Math.max(1, Math.round(h * 60))}m of work</span>"></i>` : "")).join("");
  return `<div class="strip">${blocks}<b style="left:${f2((now / 24) * 100)}%"></b></div>
  <div class="strip-k"><span>12am</span><span>6am</span><span>12pm</span><span>6pm</span><span>12am</span></div>`;
}
