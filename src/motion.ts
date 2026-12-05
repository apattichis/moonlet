/**
 * Ambient motion: the orbits, breathing glows, twinkling stars and a waiting moonlet's ring.
 *
 * Each motion is a looping Web Animation of a transform or opacity on a layer of its own, so the compositor
 * plays it at the display's own rate with no script, style or painting per frame: the GPU turns, scales or
 * fades a picture it already has, and the orbits glide. Every loop is pinned to the page's clock, so a
 * moonlet drawn again (a re-render, one more session) carries on from exactly where it was.
 *
 * Motion runs only while something is happening; stopping holds everything where it is, and nothing is
 * drawn. Measured on a 165 Hz screen with three orbits turning: about 17% of one core, most of it the GPU
 * process compositing each refresh. Stepping at 55 a second saved only 2 points (the page then wakes on
 * every refresh to step), and the old 15-a-second timer, at 9%, visibly ticked.
 *
 * On battery (Settings: Lighter motion on battery), each loop is held and stepped 30 times a second on a plain
 * timer instead: still fluid, and the page wakes only for those steps rather than every refresh.
 */

export interface Motion {
  select: string;
  keyframes: Keyframe[];
  ms: number;
  easing?: string;
  /** Each element runs this many ms ahead of the one before it. */
  stagger?: number;
}

const reduced = matchMedia("(prefers-reduced-motion: reduce)");

/** Steps a second for ambient motion on battery. */
export const LOW_POWER_FPS = 30;

/** The loop each moving element plays, and the motion it came from (a motion can change, say its pace). */
const loops = new Map<Element, { anim: Animation; key: string }>();

/** Stop the loops of elements that have left the page: a running one would keep the page drawing. */
function forgetGone() {
  for (const [el, { anim }] of loops) {
    if (!el.isConnected) {
      anim.cancel();
      loops.delete(el);
    }
  }
}

/**
 * Move what `motions` select under `root` until the returned stop is called. Still, for reduced motion. With
 * `fps`, every loop is held and stepped that many times a second on a timer instead of played every refresh.
 */
export function ambient(root: Element, motions: Motion[], { fps }: { fps?: number } = {}): () => void {
  if (reduced.matches) return () => {};
  const keyed = motions.map((m) => [m, JSON.stringify([m.keyframes, m.ms, m.easing])] as const);
  /** Stepped mode: each element this call moves, and where its loop starts on the page's clock. */
  const stepped = new Map<Element, number>();
  /** Everything this call moves, so stopping it holds only its own loops (another call can share the root). */
  const mine = new Set<Element>();
  const scan = () => {
    forgetGone();
    const now = performance.now();
    for (const [m, key] of keyed) {
      root.querySelectorAll(m.select).forEach((el, i) => {
        mine.add(el);
        const at = -(m.stagger ?? 0) * i; // pinned to the page's clock
        let loop = loops.get(el);
        if (loop?.key !== key) {
          loop?.anim.cancel();
          loop = { anim: el.animate(m.keyframes, { duration: m.ms, iterations: Infinity, easing: m.easing ?? "linear" }), key };
          loops.set(el, loop);
          if (!fps) loop.anim.startTime = at;
        }
        if (fps) {
          if (loop.anim.playState === "running") loop.anim.pause();
          loop.anim.currentTime = now - at;
          stepped.set(el, at);
        } else if (loop.anim.playState !== "running") {
          loop.anim.startTime = at;
        }
      });
    }
  };
  scan();
  const timer = fps
    ? setInterval(() => {
        const now = performance.now();
        for (const [el, at] of stepped) {
          const loop = loops.get(el);
          if (!loop || !el.isConnected) stepped.delete(el);
          else loop.anim.currentTime = now - at;
        }
      }, 1000 / fps)
    : undefined;
  // New elements start moving before they're first drawn: observer callbacks run ahead of the next frame.
  // Text changing (a number counting up every frame) adds or leaves no element, so it never needs a look.
  const watch = new MutationObserver((changes) => {
    if (changes.some((c) => c.type === "attributes" || [...c.addedNodes, ...c.removedNodes].some((n) => n.nodeType === Node.ELEMENT_NODE))) scan();
  });
  // (One observer callback covers a whole burst of changes, so a re-render scans once.)
  watch.observe(root, { childList: true, subtree: true, attributeFilter: ["class"] });
  return () => {
    clearInterval(timer);
    watch.disconnect();
    // What stops often leaves at the same moment (the last session finishing removes its orbit).
    forgetGone();
    for (const el of mine) loops.get(el)?.anim.pause();
  };
}

/** A breath: out and back with the ease of a sine, so it never visibly stops or starts. */
const SINE = "cubic-bezier(0.37, 0, 0.63, 1)";
const EASE_OUT = "cubic-bezier(0.33, 1, 0.68, 1)";

/**
 * The resting moonlet asleep: a slow breath, and a crescent drifting up off it every 2.2 seconds, one on each
 * out-breath, like quiet snoring. The whole moon breathes (not its image, whose shadow would redraw).
 */
export const sleeping: Motion[] = [
  {
    select: ".rest-moon",
    keyframes: [{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-1.5px) scale(1.025)" }, { transform: "translateY(0) scale(1)" }],
    ms: 4_400,
    easing: SINE,
  },
  {
    select: ".rest-moon .zz",
    keyframes: [
      { opacity: 0, transform: "translate(0, 0) scale(0.55)" },
      { opacity: 0.9, transform: "translate(3px, -6px) scale(0.8)", offset: 0.3 },
      { opacity: 0, transform: "translate(10px, -22px) scale(1)" },
    ],
    ms: 4_400,
    easing: EASE_OUT,
    stagger: 2_200,
  },
];

/** Moonlets turning: clockwise in 7 seconds, or counterclockwise in 11 on a `.rev` layer. */
export const turning: Motion[] = [
  { select: ".spin-layer:not(.rev)", keyframes: [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], ms: 7_000 },
  { select: ".spin-layer.rev", keyframes: [{ transform: "rotate(0deg)" }, { transform: "rotate(-360deg)" }], ms: 11_000 },
];

/** A ring that grows from its dot and fades, every `ms`, up to `scale` times its size. */
export const ripple = (select: string, ms: number, scale: number, from = 1): Motion => ({
  select,
  keyframes: [
    { transform: "scale(1)", opacity: from },
    { transform: `scale(${scale})`, opacity: 0 },
  ],
  ms,
  easing: EASE_OUT,
});

/** Opacity breathing between `low` and `high` every `ms`; `stagger` offsets each element by its index. */
export const breathing = (select: string, ms: number, low: number, high: number, stagger = 0): Motion => ({
  select,
  keyframes: [
    { opacity: low, easing: SINE },
    { opacity: high, easing: SINE },
    { opacity: low },
  ],
  ms,
  stagger,
});

/** Growing and fading in together every `ms`, between [scale, opacity] at rest and at the peak. */
export const swelling = (select: string, ms: number, [s0, o0]: [number, number], [s1, o1]: [number, number]): Motion => ({
  select,
  keyframes: [
    { transform: `scale(${s0})`, opacity: o0, easing: SINE },
    { transform: `scale(${s1})`, opacity: o1, easing: SINE },
    { transform: `scale(${s0})`, opacity: o0 },
  ],
  ms,
});

/** A slow full turn every `ms` (decorative rings). */
export const rotating = (select: string, ms: number): Motion => ({
  select,
  keyframes: [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
  ms,
});
