/**
 * A chat you clear away turns into moondust: its own letters, taken where they stand, burst outward from your mouse
 * and drift the way you pulled, with a flare and one ring where it broke. The graphics card moves and draws every
 * grain in a single step, so a frame costs next to nothing. Everything slow happens as you press (`gather`), or while you
 * hold the shortcut (`warmDust`), when nothing moves yet. Taking a clear back plays it in reverse (`form`): the grains
 * come home and are letters again. Several play at once. A while after the last one, its canvas is gone and nothing is
 * left running.
 */

/** Grains of text at most; more wouldn't show. */
const MAX_GRAINS = 2000;
const RING_GRAINS = 52;
/** The last grain is gone by then (ms). */
export const DUST_MS = 1250;
/** How long a grain takes to get going (s): it lifts off rather than jumps. */
const LIFT = 0.05;
/** A grain starts as the bit of ink it was and grows to its own size over this long (ms). */
const GROW_MS = 120;
/** Dust fades out over the last bit before the window's edge (px), so it's never cut off. */
const EDGE = 18;
/** The canvas stays ready this long after its last use (ms). */
const KEEP_MS = 120_000;

export interface Grain {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  /** When it lets go, and how long it lasts (ms). */
  wait: number;
  life: number;
  sway: number;
}

/**
 * Where a grain is and how visible, `t` ms after it let go: it eases into motion, then slows like something light.
 * The shader below does exactly this; here it's what the tests check.
 */
export function grainAt(g: Grain, t: number, seed = g.size) {
  const s = t / 1000;
  const eased = (s * s) / (s + LIFT) || 0;
  const travel = (1 - Math.exp(-2.5 * eased)) / 2.5;
  const k = Math.min(1, t / g.life);
  const grown = Math.min(1, t / GROW_MS);
  return {
    x: g.x + g.vx * travel,
    y: g.y + g.vy * travel + Math.sin(g.sway + eased * 4.5) * 6 * eased - Math.sin(g.sway) * 6 * eased - 12 * eased * eased,
    alpha: t >= g.life ? 0 : (1 - k) * (1 - k * k * 0.6),
    size: (seed + (g.size - seed) * grown * grown * (3 - 2 * grown)) * (1 - 0.5 * k * k),
  };
}

const VERTEX = `
attribute vec2 at; attribute vec2 vel; attribute vec4 how; attribute vec4 tint;
uniform vec2 room; uniform vec2 shift; uniform float t; uniform float lit; uniform float dpr; uniform float seed;
varying vec4 ink; varying float kind;
void main() {
  // how: size, wait, life, sway. A size below zero is the flare (-1) or the ring (-2).
  kind = how.x < -1.5 ? 2.0 : how.x < 0.0 ? 1.0 : 0.0;
  vec2 p = at; float size = how.x; float a = 1.0;
  if (kind < 0.5) {
    float age = max(0.0, t - how.y); float s = age / 1000.0;
    float eased = s > 0.0 ? s * s / (s + ${LIFT.toFixed(3)}) : 0.0;
    float travel = (1.0 - exp(-2.5 * eased)) / 2.5;
    float k = min(1.0, age / how.z);
    p += vel * travel;
    p.y += sin(how.w + eased * 4.5) * 6.0 * eased - sin(how.w) * 6.0 * eased - 12.0 * eased * eased;
    vec2 edge = min(p, room - p);
    a = age >= how.z ? 0.0 : (1.0 - k) * (1.0 - k * k * 0.6) * lit * clamp(min(edge.x, edge.y) / ${EDGE.toFixed(1)}, 0.0, 1.0);
    // A grain of text is its letter until it lets go; one around the orb (tint.a 0) isn't there yet.
    a *= max(tint.a, smoothstep(0.0, 24.0, t - how.y));
    size = mix(seed, size, smoothstep(0.0, ${GROW_MS.toFixed(1)}, age)) * (1.0 - 0.5 * k * k);
  } else if (kind < 1.5) {
    float k = max(0.0, 1.0 - t / 300.0);
    a = 0.8 * k * k; size = 15.0 + 9.0 * (1.0 - k);
  } else {
    float u = min(1.0, t / 560.0); float k = 1.0 - pow(1.0 - u, 3.0);
    a = 0.42 * (1.0 - u); size = 5.0 + 46.0 * k + 2.0;
  }
  p += shift;
  ink = vec4(tint.rgb * a, a);
  gl_Position = vec4(p.x / room.x * 2.0 - 1.0, 1.0 - p.y / room.y * 2.0, 0.0, 1.0);
  gl_PointSize = a <= 0.004 ? 0.0 : size * 2.0 * dpr + 1.0;
}`;
const FRAGMENT = `
precision highp float;
varying vec4 ink; varying float kind; uniform float t; uniform float dpr; uniform float all;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a;
  if (kind < 1.5) a = 1.0 - smoothstep(kind < 0.5 ? 0.45 : 0.0, 1.0, r);
  else {
    float u = min(1.0, t / 560.0); float k = 1.0 - pow(1.0 - u, 3.0);
    float radius = 5.0 + 46.0 * k; float px = r * (radius + 2.0);
    a = 1.0 - smoothstep(0.4 * (1.0 - k) + 0.3, 0.8 * (1.0 - k) + 0.3 + 1.0 / dpr, abs(px - radius));
  }
  gl_FragColor = ink * a * all;
}`;

/** x y, vx vy, size wait life sway, r g b a. */
const FLOATS = 12;

interface Stage {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  /** Its program is checked and set up: until then the graphics card is still at it. */
  set: boolean;
  at: (name: string) => WebGLUniformLocation | null;
  scale: number;
}

let stage: Stage | null = null;
let leaving = 0;

/** One burst (or one coming home), with its own grains. */
interface Show {
  buffer: WebGLBuffer;
  count: number;
  seed: number;
  ms: number;
  start: number;
  /** Where the dust's own clock is, how bright its grains are, and all of it, `ms` in. */
  clock: (ms: number) => number;
  lit: (ms: number) => number;
  all: (ms: number) => number;
  /** How far what it stands on has moved since. */
  shift?: () => readonly [number, number];
}
let shows: Show[] = [];
let running = 0;

function close() {
  shows = [];
  stage?.gl.getExtension("WEBGL_lose_context")?.loseContext();
  stage?.canvas.remove();
  stage = null;
}

/** The one canvas, made on first use and kept ready for a while. */
function ready(): Stage | null {
  const s = begun();
  return s && setUp(s) ? s : null;
}

/** The canvas, with its program on its way: the graphics card works on that beside us, and nothing waits for it here. */
function begun(): Stage | null {
  clearTimeout(leaving);
  leaving = window.setTimeout(close, KEEP_MS);
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.ceil(innerWidth * scale), h = Math.ceil(innerHeight * scale);
  if (stage && !stage.gl.isContextLost()) {
    const { canvas, gl } = stage;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    canvas.style.width = `${innerWidth}px`;
    canvas.style.height = `${innerHeight}px`;
    stage.scale = scale;
    return stage;
  }
  close();
  const canvas = document.createElement("canvas");
  canvas.className = "moondust";
  canvas.width = w;
  canvas.height = h;
  canvas.style.cssText = `position:fixed;inset:0;width:${innerWidth}px;height:${innerHeight}px;pointer-events:none;z-index:60;visibility:hidden`;
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: "low-power" });
  const program = gl?.createProgram();
  if (!gl || !program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.viewport(0, 0, w, h);
  const found = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!found.has(name)) found.set(name, gl.getUniformLocation(program, name));
    return found.get(name) ?? null;
  };
  stage = { canvas, gl, program, set: false, scale, at };
  document.body.appendChild(canvas);
  return stage;
}

function setUp(s: Stage): boolean {
  if (s.set) return true;
  const { gl, program } = s;
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
  gl.useProgram(program);
  for (const [name] of SHAPE) gl.enableVertexAttribArray(gl.getAttribLocation(program, name));
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  // Once, out of sight: the first drawing is the slow one.
  const none = fill(gl, new Float32Array(FLOATS * 4));
  if (none) {
    draw(s, { buffer: none, count: 4, seed: 1, ms: 0, start: 0, clock: () => DUST_MS, lit: () => 0, all: () => 0 }, 0);
    gl.deleteBuffer(none);
  }
  return (s.set = true);
}

const SHAPE = [["at", 2], ["vel", 2], ["how", 4], ["tint", 4]] as const;

function fill(gl: WebGLRenderingContext, data: Float32Array) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return buffer;
}

function draw(s: Stage, show: Show, ms: number) {
  const { gl } = s;
  gl.bindBuffer(gl.ARRAY_BUFFER, show.buffer);
  let offset = 0;
  for (const [name, size] of SHAPE) {
    gl.vertexAttribPointer(gl.getAttribLocation(s.program, name), size, gl.FLOAT, false, FLOATS * 4, offset * 4);
    offset += size;
  }
  const [dx, dy] = show.shift?.() ?? [0, 0];
  gl.uniform2f(s.at("room"), innerWidth, innerHeight);
  gl.uniform2f(s.at("shift"), dx, dy);
  gl.uniform1f(s.at("t"), show.clock(ms));
  gl.uniform1f(s.at("lit"), show.lit(ms));
  gl.uniform1f(s.at("all"), show.all(ms));
  gl.uniform1f(s.at("dpr"), s.scale);
  gl.uniform1f(s.at("seed"), show.seed);
  gl.drawArrays(gl.POINTS, 0, show.count);
}

/** Everything playing, as it is `now`. */
function drawAll(s: Stage, now: number) {
  s.gl.clearColor(0, 0, 0, 0);
  s.gl.clear(s.gl.COLOR_BUFFER_BIT);
  for (const show of shows) draw(s, show, now - show.start);
}

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

type Rgb = [number, number, number];

/** A letter's grain before anyone knows which way it will go. */
interface Speck {
  x: number;
  y: number;
  rgb: Rgb;
}

export interface Dust {
  /**
   * Let it go: which way (1 right, -1 left), how fast you pulled (px a second), where the row had got to, and the
   * spot it breaks from (your mouse; its dot without one).
   */
  burst: (dir: number, speed: number, pulled: { x: number; degrees: number; alpha: number }, at?: { x: number; y: number }) => void;
}

const TEXT = ".r-proj,.r-branch,.r-time,.r-open,.r-sum,.r-ctx,.c-proj,.c-time,.c-ask,.c-picks,.c-text,.elsewhere";

/** The row's letters, drawn once off screen word by word exactly where the page has them, then read back. */
function specksOf(row: HTMLElement, box: DOMRect, scale: number): { specks: Speck[]; seed: number } {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(box.width * scale));
  c.height = Math.max(1, Math.ceil(box.height * scale));
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return { specks: [], seed: 1 };
  const range = document.createRange();
  for (const el of row.querySelectorAll<HTMLElement>(TEXT)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const s = getComputedStyle(el);
    g.save();
    g.scale(scale, scale);
    g.beginPath();
    g.rect(r.x - box.x, r.y - box.y - 1, r.width, r.height + 2);
    g.clip();
    g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    g.fillStyle = s.color;
    g.textBaseline = "alphabetic";
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (const m of (node.textContent ?? "").matchAll(/\S+/g)) {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const w = range.getBoundingClientRect();
        const size = g.measureText(m[0]);
        if (!w.width || !size.width) continue;
        // The page's letters are a touch wider than plain ones: each word is fitted to the place it has.
        g.save();
        g.translate(w.x - box.x, w.y - box.y + (w.height * size.fontBoundingBoxAscent) / (size.fontBoundingBoxAscent + size.fontBoundingBoxDescent));
        g.scale(w.width / size.width, 1);
        g.fillText(m[0], 0, 0);
        g.restore();
      }
    }
    g.restore();
  }
  const { data, width } = g.getImageData(0, 0, c.width, c.height);
  const inked: number[] = [];
  for (let i = 3; i < data.length; i += 4) if (data[i] > 80) inked.push((i - 3) / 4);
  const every = Math.max(1, inked.length / MAX_GRAINS);
  const specks: Speck[] = [];
  for (let f = 0; f < inked.length; f += every) {
    const p = inked[Math.floor(f)];
    specks.push({ x: ((p % width) + 0.5) / scale, y: (Math.floor(p / width) + 0.5) / scale, rgb: [data[p * 4] / 255, data[p * 4 + 1] / 255, data[p * 4 + 2] / 255] });
  }
  // Together they start with as much ink as the letters had: a soft point covers about 0.55 of its circle.
  return { specks, seed: Math.max(0.1, (2 * Math.sqrt(every / (0.55 * Math.PI)) - 1) / (2 * scale)) };
}

/** Play what's in `data` until its time is up, beside whatever else is playing. */
function play(s: Stage, data: Float32Array, count: number, show: Omit<Show, "buffer" | "count" | "start">): Show | null {
  const buffer = fill(s.gl, data.subarray(0, count * FLOATS));
  if (!buffer) return null;
  const mine: Show = { ...show, buffer, count, start: performance.now() };
  shows.push(mine);
  // It's on screen only while something plays: waiting, it costs nothing.
  s.canvas.style.visibility = "visible";
  // The first picture is up before the row goes, so there's no frame without either.
  drawAll(s, mine.start);
  if (!running) running = requestAnimationFrame(frame);
  return mine;
}

function frame() {
  running = 0;
  const s = stage;
  if (!s || s.gl.isContextLost()) return void (shows = []);
  const now = performance.now();
  for (const done of shows.filter((x) => now - x.start > x.ms)) stop(done);
  drawAll(s, now);
  if (shows.length) running = requestAnimationFrame(frame);
  else s.canvas.style.visibility = "hidden";
}

function stop(show: Show) {
  if (!shows.includes(show)) return;
  shows = shows.filter((x) => x !== show);
  stage?.gl.deleteBuffer(show.buffer);
}

const steady = () => 1;

/** Get the canvas ready while nothing moves, without waiting for it: it's there by the time you need it. */
export function warmDust() {
  const s = reducedMotion() ? null : begun();
  if (!s || s.set) return;
  const done = s.gl.getExtension("KHR_parallel_shader_compile");
  const look = () => {
    if (stage !== s || s.set || s.gl.isContextLost()) return;
    if (done && !s.gl.getProgramParameter(s.program, done.COMPLETION_STATUS_KHR)) return void setTimeout(look, 12);
    setUp(s);
  };
  setTimeout(look, 12);
}

/** A day completes an orbit: dust runs a lap around the orb and lets go. `big` (a full moon, a new trail): more of it, and a ring. */
export function bloom(orb: HTMLElement, colors: readonly string[], big: boolean) {
  const s = ready();
  if (!s) return;
  const box = orb.getBoundingClientRect();
  const h = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const rim = box.width / 2 - 1;
  const grains = big ? 460 : 240;
  const data = new Float32Array((grains + (big ? 1 : 0)) * FLOATS);
  const inks = colors.map(rgbOf);
  const LAP = big ? 430 : 380;
  let n = 0;
  const add = (g: Grain, rgb: Rgb) => data.set([g.x, g.y, g.vx, g.vy, g.size, g.wait, g.life, g.sway, ...rgb, 0], FLOATS * n++);
  for (let i = 0; i < grains; i++) {
    const turn = i / grains;
    const angle = turn * Math.PI * 2 - Math.PI / 2 + (Math.random() - 0.5) * 0.05;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    // Out, and on the way the lap runs, like sparks off a wheel.
    const out = (big ? 34 : 24) + Math.random() ** 2 * (big ? 190 : 130), along = 30 + Math.random() * 70;
    const r = rim + (Math.random() - 0.5) * 2;
    const glint = Math.random() < 0.12;
    add(
      {
        x: h.x + cos * r,
        y: h.y + sin * r,
        vx: cos * out - sin * along,
        vy: sin * out + cos * along,
        size: glint ? 1.5 + Math.random() * 0.8 : 0.7 + Math.random() * 0.6,
        wait: turn * LAP + Math.random() * 30,
        life: (glint ? 640 : 460) + Math.random() * 160,
        sway: Math.random() * 6.3,
      },
      inks[i % inks.length],
    );
  }
  if (big) add({ ...h, vx: 0, vy: 0, size: -2, wait: 0, life: 1, sway: 0 }, inks[0]);
  play(s, data, n, { seed: 0.2, ms: DUST_MS, clock: (t) => t, lit: steady, all: steady });
}

/** "#fff" or "#b7bfcd" as shares of red, green and blue. */
export function rgbOf(hex: string): Rgb {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  return Number.isNaN(n) || full.length !== 6 ? [1, 1, 1] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A row's letters as grains, and where it breaks by itself. */
function read(row: HTMLElement, scale: number) {
  const box = row.getBoundingClientRect();
  const dot = row.querySelector<HTMLElement>(".r-dot,.mark")?.getBoundingClientRect();
  const style = getComputedStyle(row);
  return {
    box,
    ...specksOf(row, box, scale),
    heart: dot ? { x: dot.x + dot.width / 2 - box.x, y: dot.y + dot.height / 2 - box.y } : { x: 16, y: box.height / 2 },
    pearl: rgbOf(style.getPropertyValue("--pearl-a").trim()),
    ink: rgbOf(style.getPropertyValue("--pearl-b").trim()),
  };
}

/** By key, a row breaks at the end Moonlet is on, and blows away from it: `dir` is that way (1 right, -1 left). */
export const breaksAt = (box: { x: number; y: number; width: number; height: number }, dir: number) => ({ x: dir > 0 ? box.x + 18 : box.x + box.width - 18, y: box.y + box.height / 2 });
/** As hard as a good pull (px a second). */
export const KEY_SPEED = 700;

/**
 * Every grain of a row as it breaks: `place` says where each letter stands, `h` where it breaks from. `ball` is where the
 * flare and the ring are, and what goes first from there (so in reverse, what comes home last): `h`, unless it's said.
 */
function grains({ specks, pearl, ink }: ReturnType<typeof read>, place: (x: number, y: number) => { x: number; y: number }, h: { x: number; y: number }, dir: number, push: number, ball = h) {
  const data = new Float32Array((specks.length + RING_GRAINS + 2) * FLOATS);
  let n = 0;
  const add = (g: Grain, rgb: Rgb) => data.set([g.x, g.y, g.vx, g.vy, g.size, g.wait, g.life, g.sway, ...rgb, 1], FLOATS * n++);
  const still = { vx: 0, vy: 0, wait: 0, life: 1, sway: 0 };
  add({ ...ball, ...still, size: -1 }, pearl);
  for (const speck of specks) {
    const from = place(speck.x, speck.y);
    // Nearest your mouse goes first and hardest; the break runs outward from there.
    const dx = from.x - h.x, dy = from.y - h.y, far = Math.hypot(dx, dy) || 1;
    const force = (45 + 235 * Math.exp(-far / 75)) * (0.55 + Math.random() * 0.75);
    const glint = Math.random() < 0.08;
    add(
      {
        ...from,
        vx: (dx / far) * force + dir * (25 + Math.random() ** 2 * 120 + push * (0.3 + Math.random() * 0.5)),
        vy: (dy / far) * force * 0.9 + (Math.random() - 0.55) * 150,
        size: glint ? 1.6 + Math.random() * 0.8 : 0.8 + Math.random() * 0.5,
        wait: Math.min(230, Math.hypot(from.x - ball.x, from.y - ball.y) * 0.85) + Math.random() * 40,
        life: (glint ? 760 : 520) + Math.random() * 220,
        sway: Math.random() * 6.3,
      },
      speck.rgb,
    );
  }
  for (let i = 0; i < RING_GRAINS; i++) {
    const angle = (i / RING_GRAINS) * Math.PI * 2 + Math.random() * 0.2, v = 60 + Math.random() * 200;
    add({ ...ball, vx: Math.cos(angle) * v + dir * 45, vy: Math.sin(angle) * v, size: 1 + Math.random() * 1.1, wait: Math.random() * 30, life: 460 + Math.random() * 360, sway: Math.random() * 6.3 }, i % 3 ? pearl : ink);
  }
  add({ ...ball, ...still, size: -2 }, pearl);
  return { data, count: n };
}

/** Get a row's dust ready while it still stands where it belongs (as you press). */
export function gather(row: HTMLElement): Dust {
  const s = ready();
  const it = s && read(row, s.scale);
  const burst: Dust["burst"] = (dir, speed, pulled, at) => {
    const now = ready();
    if (!now || !it) return;
    // One still coming home goes again: its first show is over.
    const coming = forming.get(row);
    if (coming) stop(coming);
    const { box, heart, seed } = it;
    // From where each letter stood to where the pull has carried it: moved, and turned about the row's middle.
    const a = (pulled.degrees * Math.PI) / 180, mx = box.width / 2, my = box.height / 2;
    const moved = (x: number, y: number) => ({
      x: box.x + pulled.x + mx + (x - mx) * Math.cos(a) - (y - my) * Math.sin(a),
      y: box.y + my + (x - mx) * Math.sin(a) + (y - my) * Math.cos(a),
    });
    const { data, count } = grains(it, moved, at ?? moved(heart.x, heart.y), dir, Math.min(260, Math.abs(speed) * 0.2));
    // It starts as bright as the row was, so nothing blinks; grains that haven't let go yet are still its letters.
    play(now, data, count, { seed, ms: DUST_MS, clock: (t) => t, lit: (t) => pulled.alpha + (1 - pulled.alpha) * Math.min(1, t / 140), all: steady });
  };
  return { burst };
}

/** How long a row takes to come home, and to hand over to the real one (ms). */
export const FORM_MS = 520;
const HAND_MS = 130;
/** How far out its grains start: that long after a burst. */
const OUT_MS = 560;
const forming = new WeakMap<Element, Show>();

/** The burst's clock run backwards: from far out to home, a little gentler at the end. */
export const homeward = (ms: number) => OUT_MS * Math.pow(Math.max(0, 1 - ms / FORM_MS), 1.35);

/** A clear taken back: the burst in reverse. The dust comes home from where it went, the last of it into the ball. */
export function form(row: HTMLElement, dir: 1 | -1) {
  const s = reducedMotion() ? null : ready();
  if (!s) return;
  const it = read(row, s.scale);
  const { box, heart, seed } = it;
  const place = (x: number, y: number) => ({ x: box.x + x, y: box.y + y });
  const { data, count } = grains(it, place, breaksAt(box, dir), dir, KEY_SPEED * 0.2, place(heart.x, heart.y));
  const total = FORM_MS + HAND_MS;
  const show = play(s, data, count, {
    seed,
    ms: total,
    clock: homeward,
    lit: (ms) => Math.min(1, ms / 90),
    // Home, its letters are exactly where the real ones are: one fades as the other comes up.
    all: (ms) => 1 - Math.max(0, Math.min(1, (ms - FORM_MS) / HAND_MS)),
    // The list makes room meanwhile: the dust goes with the row.
    shift: () => {
      const now = row.isConnected ? row.getBoundingClientRect() : box;
      return [now.x - box.x, now.y - box.y];
    },
  });
  if (!show) return;
  forming.set(row, show);
  row.animate([{ opacity: 0 }, { opacity: 0, offset: (FORM_MS - 30) / total }, { opacity: 1 }], { duration: total });
  // The ball takes the last of it in.
  row.querySelector(".r-dot,.mark")?.animate([{ scale: 0.6 }, { scale: 1.42, offset: 0.42 }, { scale: 0.94, offset: 0.74 }, { scale: 1 }], { duration: 360, delay: FORM_MS - 60, easing: "ease-out", fill: "backwards" });
}
