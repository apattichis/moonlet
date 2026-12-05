/**
 * Your agents' hours as a flight (History > Totals): an hour of agent work is an hour of flight, on the real timetable
 * of the people who went. Six flights to the Moon and back, as Apollo flew them, then one to Mars, where you stay.
 * Every flight leaves from Earth. It's all worked out from your hours, so there's nothing to store or lose.
 */

interface Trip {
  /** Who flew it. */
  by: string;
  /** Hours after launch: at the Moon (or on Mars). */
  there: number;
}

export interface MoonTrip extends Trip {
  to: "moon";
  /** Hours after launch: on the ground, off it again, on the way home, home. */
  land: number;
  lift: number;
  leave: number;
  home: number;
  /** Where it landed: its name, and its latitude and longitude (degrees, north and east positive). */
  site: string;
  at: [number, number];
}

export interface MarsTrip extends Trip {
  to: "mars";
}

export type Flight = MoonTrip | MarsTrip;

/** Whole hours, from NASA's mission records. Perseverance flew from 30 July 2020 to 18 February 2021. */
export const FLIGHTS: Flight[] = [
  { to: "moon", by: "Apollo 11", there: 76, land: 103, lift: 124, leave: 135, home: 195, site: "in the Sea of Tranquility", at: [0.7, 23.5] },
  { to: "moon", by: "Apollo 12", there: 83, land: 111, lift: 142, leave: 172, home: 245, site: "in the Ocean of Storms", at: [-3, -23.4] },
  { to: "moon", by: "Apollo 14", there: 82, land: 108, lift: 142, leave: 149, home: 216, site: "at Fra Mauro", at: [-3.6, -17.5] },
  { to: "moon", by: "Apollo 15", there: 79, land: 105, lift: 172, leave: 224, home: 295, site: "by Hadley Rille", at: [26.1, 3.6] },
  { to: "moon", by: "Apollo 16", there: 74, land: 104, lift: 176, leave: 200, home: 266, site: "in the Descartes Highlands", at: [-9, 15.5] },
  { to: "moon", by: "Apollo 17", there: 86, land: 110, lift: 185, leave: 234, home: 302, site: "at Taurus-Littrow", at: [20.2, 30.8] },
  { to: "mars", by: "Perseverance", there: 4881 },
];

export const MOON_FLIGHTS = FLIGHTS.filter((f): f is MoonTrip => f.to === "moon");

/** On the way, circling, on the ground, circling again, on the way home; or on Mars, for good. */
export type Stage = "out" | "orbit" | "ground" | "again" | "home" | "stay";

export interface Where {
  flight: Flight;
  /** Which flight, from 0, and your hours when it left. */
  n: number;
  from: number;
  /** Hours into it. */
  h: number;
  stage: Stage;
  /** How far along this stage, 0 to 1. */
  part: number;
  /** Flights that have landed on the Moon, this one too once it has. */
  landings: number;
  /** What comes next, and the hours left until it; nothing once you're on Mars. */
  next?: { name: string; hours: number };
}

/** Where your hours have taken you. */
export function whereAt(hours: number): Where {
  let n = 0, from = 0;
  for (; n < FLIGHTS.length - 1; n++) {
    const f = FLIGHTS[n];
    if (f.to !== "moon" || hours < from + f.home) break;
    from += f.home;
  }
  const flight = FLIGHTS[n], h = Math.max(0, hours - from);
  const at = (stage: Stage, start: number, end: number, next: string, landings = n): Where => ({ flight, n, from, h, stage, part: Math.min(1, (h - start) / (end - start)), landings, next: { name: next, hours: Math.max(1, Math.ceil(end - h)) } });
  if (flight.to === "mars") return h < flight.there ? at("out", 0, flight.there, "Mars") : { flight, n, from, h, stage: "stay", part: 1, landings: n };
  if (h < flight.there) return at("out", 0, flight.there, "The Moon");
  if (h < flight.land) return at("orbit", flight.there, flight.land, "Landing");
  if (h < flight.lift) return at("ground", flight.land, flight.lift, "Lift off", n + 1);
  if (h < flight.leave) return at("again", flight.lift, flight.leave, "Heading home", n + 1);
  return at("home", flight.leave, flight.home, "Earth", n + 1);
}

export interface Goal {
  name: string;
  /** Hours into the flight. */
  at: number;
  /** Done, the one you're flying to, or later. */
  state: "done" | "next" | "later";
  /** How far you are from this one to the one after it, 0 to 1. */
  on: number;
}

/** This flight's goals, in order. */
export function goals({ flight, h }: Pick<Where, "flight" | "h">): Goal[] {
  const list: [string, number][] = [["Take off", 0], ...(flight.to === "mars" ? ([["Mars", flight.there]] as [string, number][]) : ([["The Moon", flight.there], ["Landing", flight.land], ["Lift off", flight.lift], ["Heading home", flight.leave], ["Earth", flight.home]] as [string, number][]))];
  const next = list.findIndex(([, at], i) => i > 0 && h < at);
  return list.map(([name, at], i) => ({ name, at, state: next < 0 || i < next ? "done" : i === next ? "next" : "later", on: i < list.length - 1 ? Math.max(0, Math.min(1, (h - at) / (list[i + 1][1] - at))) : 0 }));
}

/** What the tile says about it: the news, then a fact. */
export function says({ flight, stage, part, h, n }: Where): [string, string] {
  if (h === 0 && n === 0) return ["Ready for take off.", "Your agents' first hour starts the flight."];
  if (flight.to === "mars") return stage === "stay" ? ["You live on Mars now.", "Nobody has been here before you."] : [`${percent(part)} of the way to Mars.`, `${flight.by} took ${flight.there.toLocaleString("en-GB")} hours.`];
  switch (stage) {
    case "out":
      return [`${percent(part)} of the way to the Moon.`, `${flight.by} took ${flight.there} hours.`];
    case "orbit":
      return h < parts(flight)[1][1] ? ["You're circling the Moon.", "Landing is next."] : ["You're on your way down.", "Landing is the hard part."];
    case "ground":
      return ["You've landed on the Moon.", `Your flag stays here, ${flight.site}.`];
    case "again":
      return [h < parts(flight)[3][1] ? "You've lifted off." : "You're circling the Moon again.", "Next, the way home."];
    default:
      return ["You're flying home.", `${flight.by} was back after ${flight.home} hours.`];
  }
}

/** Never 0% once you've left, nor 100% before you're there. */
const percent = (part: number) => `${Math.max(1, Math.min(99, Math.floor(part * 100)))}%`;

/* ------------------------------------------------------------------ the picture */

/** The picture's size, and the Moon (or Mars): its middle, its radius, and the circle flown around it. */
export const SKY = { w: 880, h: 356 };
export const BALL = { x: 730, y: 156, r: 82, ring: 118 };

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Where the line joins the circle, and where it leaves for home (measured clockwise from the right). */
const JOIN = rad(68), LEAVE = rad(-125);
const ring = (a: number): Point => [BALL.x + BALL.ring * Math.cos(a), BALL.y + BALL.ring * Math.sin(a)];

type Point = [number, number];
type Cubic = [Point, Point, Point, Point];
const cubic = ([a, b, c, d]: Cubic, t: number): Point => {
  const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [0, 1].map((i) => k[0] * a[i] + k[1] * b[i] + k[2] * c[i] + k[3] * d[i]) as Point;
};
/** Which way you're going on the circle: against the clock. */
const heading = (a: number): Point => [Math.sin(a), -Math.cos(a)];
const step = ([x, y]: Point, [dx, dy]: Point, by: number): Point => [x + dx * by, y + dy * by];
const joinAt = ring(JOIN), leaveAt = ring(LEAVE);
/** Where the way down leaves the circle, and where the way up meets it again. */
const DOWN = rad(10), UP = rad(-118);

/** A place on the Moon, as it faces us. */
export const onMoon = ([lat, lon]: [number, number]): Point => [BALL.x + BALL.r * Math.cos(rad(lat)) * Math.sin(rad(lon)), BALL.y - BALL.r * Math.sin(rad(lat))];
/** Where the flag stands on Mars. */
export const MARS_FLAG: Point = [BALL.x + 20, BALL.y + 26];
/** Your moonlet on the ground, beside its flag. */
const landedAt = (f: Flight): Point => (f.to === "mars" ? [MARS_FLAG[0] - 23, MARS_FLAG[1] - 24] : step(onMoon(f.at), [-22, -24], 1));

// Each line meets the next along it, so every turn is smooth. The last of the way down is straight down, as a lander's is.
const LEFT: Cubic = [[118, 306], [236, 196], [372, 196], [492, 250]];
const OUT: Cubic[] = [LEFT, [[492, 250], [612, 304], step(joinAt, heading(JOIN), -120), joinAt]];
const HOME: Cubic = [leaveAt, step(leaveAt, heading(LEAVE), 144), [452, 320], [214, 327]];
const wayDown = (to: Point): Cubic => [ring(DOWN), step(ring(DOWN), heading(DOWN), 85), [to[0], to[1] - 78], to];
// Straight up, or a little to the right where there's no room to turn.
const wayUp = (from: Point): Cubic => [from, [Math.max(from[0], 738), from[1] - Math.min(84, (from[1] - 48) * 0.85)], step(ring(UP), heading(UP), -52), ring(UP)];
// Mars is far: straight in, then over and down.
const toMars = (to: Point): Cubic[] => [LEFT, [[492, 250], [590, 294], [650, 245], [664, 176]], [[664, 176], [681, 93], [to[0], to[1] - 84], to]];

/** The whole line as points a couple of pixels apart, with how far along each one is. */
interface Line {
  points: Point[];
  length: number[];
}
function line(parts: Point[][]): Line & { ends: number[] } {
  const points: Point[] = [], length: number[] = [], ends: number[] = [];
  for (const part of parts) {
    for (const p of part) {
      const last = points[points.length - 1];
      const step = last ? Math.hypot(p[0] - last[0], p[1] - last[1]) : 0;
      if (last && step < 1e-6) continue;
      points.push(p);
      length.push((length[length.length - 1] ?? 0) + step);
    }
    ends.push(length[length.length - 1]);
  }
  return { points, length, ends };
}
const many = (n: number, at: (t: number) => Point) => Array.from({ length: n + 1 }, (_, i) => at(i / n));
const drawn = (cs: Cubic[], n: number) => cs.flatMap((c) => many(n, (t) => cubic(c, t)));
const arc = (a: number, b: number) => many(120, (t) => ring(a + (b - a) * t));
const LINES = new Map<Flight, ReturnType<typeof line>>(
  FLIGHTS.map((f): [Flight, ReturnType<typeof line>] => {
    const to = landedAt(f);
    if (f.to === "mars") return [f, line([drawn(toMars(to).slice(0, 2), 160), drawn(toMars(to).slice(2), 160)])];
    return [f, line([drawn(OUT, 160), arc(JOIN, DOWN), drawn([wayDown(to)], 200), drawn([wayUp(to)], 200), arc(UP, LEAVE), drawn([HOME], 240)])];
  }),
);

/** The flight's parts: from which hour to which. The way down starts near the end of the circling; the way up is quick. */
function parts(f: Flight): [number, number][] {
  const { ends } = LINES.get(f)!;
  if (f.to === "mars") {
    const down = f.there * (ends[0] / ends[1]);
    return [[0, down], [down, f.there]];
  }
  const down = f.land - 0.45 * (f.land - f.there), up = f.lift + 0.5 * (f.leave - f.lift);
  return [[0, f.there], [f.there, down], [down, f.land], [f.lift, up], [up, f.leave], [f.leave, f.home]];
}

/** How far along the line a moment of the flight is. The hours on the ground are one place. */
export function along(f: Flight, h: number): number {
  const { ends } = LINES.get(f)!;
  let far = 0;
  parts(f).forEach(([a, b], i) => {
    if (h > a) far = (ends[i - 1] ?? 0) + (ends[i] - (ends[i - 1] ?? 0)) * Math.min(1, (h - a) / (b - a));
  });
  return far;
}

/** The point that far along the line. */
export function pointAt(far: number, f: Flight): Point {
  const { points, length } = LINES.get(f)!;
  let lo = 0, hi = length.length - 1;
  if (far <= 0) return points[0];
  if (far >= length[hi]) return points[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (length[mid] <= far) lo = mid;
    else hi = mid;
  }
  const t = (far - length[lo]) / (length[hi] - length[lo]);
  return [points[lo][0] + (points[hi][0] - points[lo][0]) * t, points[lo][1] + (points[hi][1] - points[lo][1]) * t];
}

const at = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** The stretch of line between two distances, as path data; empty for none. */
export function stretch(a: number, b: number, f: Flight): string {
  if (b - a < 0.2) return "";
  const { points, length } = LINES.get(f)!;
  let d = `M${at(pointAt(a, f))}`;
  for (let i = 0; i < points.length; i++) if (length[i] > a && length[i] < b) d += `L${at(points[i])}`;
  return `${d}L${at(pointAt(b, f))}`;
}

/** The line still to fly: to the Moon (or down to Mars), and once you've left it, home. */
export function ahead(stage: Stage, far: number, f: Flight): string {
  const { ends } = LINES.get(f)!;
  if (stage === "out") return stretch(far, f.to === "mars" ? ends[1] : ends[0], f);
  return stage === "home" ? stretch(Math.max(far, ends[4]), ends[5], f) : "";
}

/** Neil Armstrong's first words on the Moon, as they were heard. Your moonlet says them on its own first landing. */
export const FIRST_WORDS = ["\u201cThat\u2019s one small step for man,", "one giant leap for mankind.\u201d"];
export const talks = (f: Flight, h: number) => f === FLIGHTS[0] && f.to === "moon" && h >= f.land && h < f.lift;

export type Face = "sleepy" | "neutral" | "curious" | "hello" | "focused" | "cheer";

/** How your moonlet looks at a moment of a flight. */
export interface Pose {
  x: number;
  y: number;
  /** Smaller as it goes down, for it's going away from you. */
  size: number;
  /** 0 in space, 1 on the ground. */
  down: number;
  face: Face;
}

/** Where your moonlet is and what it makes of it. */
export function pose(f: Flight, h: number): Pose {
  const [x, y] = pointAt(along(f, h), f);
  const p = parts(f);
  const on = ([a, b]: [number, number]) => Math.max(0, Math.min(1, (h - a) / (b - a)));
  const down = f.to === "mars" ? on(p[1]) : on(p[2]) - on(p[3]);
  const soft = down * down * (3 - 2 * down);
  return { x, y, size: 1 - 0.3 * soft, down, face: face(f, h, on(p[0])) };
}

/** Calm while it's far, curious in the middle, glad when it's near. */
const nearing = (part: number): Face => (part < 1 / 3 ? "neutral" : part < 2 / 3 ? "curious" : "hello");

/** The landing is the hard part, being there the happy one; and the same again on the way back. */
function face(f: Flight, h: number, out: number): Face {
  if (h <= 0) return f === FLIGHTS[0] ? "sleepy" : "cheer";
  if (out < 1) return out < 0.05 ? "hello" : nearing(out);
  if (f.to === "mars") return h < f.there ? "focused" : "cheer";
  const [, circling, , up] = parts(f);
  if (h < circling[1]) return "hello";
  if (h < f.land) return "focused";
  if (h < f.lift) return "cheer";
  if (h < up[1]) return "focused";
  if (h < f.leave) return "hello";
  const back = (h - f.leave) / (f.home - f.leave);
  return back < 0.86 ? nearing(back / 0.86) : back < 0.97 ? "focused" : "cheer";
}

/** The flight so far, played back: how long it takes, and which hour of it to show when. */
export function replay({ flight, h }: Pick<Where, "flight" | "h">): { ms: number; at: (ms: number) => number } {
  const p = parts(flight);
  const inOut = (t: number) => t * t * (3 - 2 * t), out = (t: number) => 1 - (1 - t) * (1 - t), even = (t: number) => t;
  const scenes: [number, number, number, (t: number) => number][] =
    flight.to === "mars"
      ? [[...p[0], 2600, inOut], [...p[1], 1700, out]]
      : [[...p[0], 2300, inOut], [...p[1], 750, even], [...p[2], 1700, out], [flight.land, flight.lift, flight === FLIGHTS[0] ? 4200 : 1300, even], [...p[3], 1100, inOut], [...p[4], 450, even], [...p[5], 1900, inOut]];
  const seen: { from: number; to: number; ms: number; ease: (t: number) => number }[] = [];
  for (const [a, b, ms, ease] of scenes) {
    if (h <= a && seen.length) break;
    // The one you're in stops where you are, gently.
    const share = Math.min(1, Math.max(0, (h - a) / (b - a)));
    seen.push({ from: a, to: a + (b - a) * share, ms: share < 1 ? Math.max(700, ms * share) : ms, ease: share < 1 ? out : ease });
  }
  return {
    ms: seen.reduce((sum, x) => sum + x.ms, 0),
    at(ms) {
      for (const x of seen) {
        if (ms < x.ms) return x.from + (x.to - x.from) * x.ease(Math.max(0, ms) / x.ms);
        ms -= x.ms;
      }
      return h;
    },
  };
}
