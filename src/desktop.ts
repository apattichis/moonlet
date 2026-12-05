/**
 * Desktop-only glue (Tauri). In the browser preview none of this runs.
 *
 * The window keeps one size. It opens toward the middle of the screen, and
 * clicks pass through its empty parts. Resizing a web view shows the old frame
 * at the new size for a moment, so we never resize while anything is visible:
 * dragging moves the window as is (in Rust), and switching sides happens behind
 * a short fade.
 */
import { invoke } from "@tauri-apps/api/core";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { EDGE, ORB_SIZE, SNAP, type Side } from "./dock";
import { isTauri } from "./live";

/** Room kept around the orb inside the window, for its shadow and glow. */
export const PAD = 24;
export const GLIDE_MS = 280;

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the orb's top-left corner is on screen (logical px). */
let orb = { x: 0, y: 0 };
let frame: Frame = { x: 0, y: 0, w: 0, h: 0 };

/** Read where the window and the orb actually are. */
async function measure(orbRect: DOMRect) {
  const win = getCurrentWindow();
  const [pos, size, scale] = await Promise.all([win.outerPosition(), win.outerSize(), win.scaleFactor()]);
  frame = { x: pos.x / scale, y: pos.y / scale, w: size.width / scale, h: size.height / scale };
  orb = { x: frame.x + orbRect.left, y: frame.y + orbRect.top };
}

export async function initDesktop(orbRect: DOMRect) {
  if (isTauri) await measure(orbRect);
}

/** The window frame that keeps the orb where it is, opening away from `side`. */
function frameFor(side: Side, w: number, h: number): Frame {
  return {
    x: side.h === "right" ? orb.x + ORB_SIZE + PAD - w : orb.x - PAD,
    y: side.v === "top" ? orb.y - PAD : orb.y + ORB_SIZE + PAD - h,
    w,
    h,
  };
}

function apply(f: Frame): Promise<void> {
  frame = f;
  return invoke("set_frame", { x: f.x, y: f.y, w: f.w, h: f.h });
}

const same = (a: Frame, b: Frame) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Only ever grows, for an unusually tall panel. */
export function fitWindow(side: Side, w: number, h: number) {
  if (!isTauri || !frame.w) return;
  const target = frameFor(side, Math.max(w, frame.w), Math.max(h, frame.h));
  if (!same(target, frame)) void apply(target);
}

/** Tell the core which areas catch clicks. Logical px, relative to the window. */
export function setHitRects(rects: [number, number, number, number][]) {
  if (isTauri) void invoke("set_hit_rects", { rects });
}

/** Move the window with the cursor until the mouse button is released. */
export function dragWindow(): Promise<void> {
  return invoke("drag_window");
}

/**
 * After a drop: work out which way to open (away from the nearest corner) and
 * where the orb should rest (kept on screen, and snapped to the edge if dropped
 * close to one and `snap` is on). If the side is unchanged, glide there now. If
 * it changed, the caller fades the orb out and calls `reanchor`.
 */
export async function settleAfterDrag(orbRect: DOMRect, current: Side, snapToEdge: boolean): Promise<{ side: Side; flip: boolean } | null> {
  await measure(orbRect);
  const monitor = await currentMonitor();
  if (!monitor) return null;
  const s = monitor.scaleFactor;
  const a = monitor.workArea;
  const left = a.position.x / s;
  const top = a.position.y / s;
  const right = left + a.size.width / s;
  const bottom = top + a.size.height / s;
  const side: Side = {
    h: orb.x + ORB_SIZE / 2 < (left + right) / 2 ? "left" : "right",
    v: orb.y + ORB_SIZE / 2 < (top + bottom) / 2 ? "top" : "bottom",
  };

  const snap = (p: number, lo: number, hi: number) => {
    const min = lo + EDGE;
    const max = hi - EDGE - ORB_SIZE;
    if (snapToEdge && p < lo + SNAP) return min;
    if (snapToEdge && p > hi - SNAP - ORB_SIZE) return max;
    return Math.min(Math.max(p, min), max);
  };
  orb = { x: snap(orb.x, left, right), y: snap(orb.y, top, bottom) };

  const flip = side.h !== current.h || side.v !== current.v;
  if (!flip) {
    const f = frameFor(side, frame.w, frame.h);
    frame = f;
    await invoke("glide_frame", { x: f.x, y: f.y, w: f.w, h: f.h, ms: GLIDE_MS });
  }
  return { side, flip };
}

/** Move the window so the orb sits in the corner for `side` (used while the orb is faded out). */
export function reanchor(side: Side): Promise<void> {
  return apply(frameFor(side, frame.w, frame.h));
}

/** Put the orb in a corner of the screen it's on (from its menu, or Settings). Call while it's faded out. */
export async function moveToCorner(side: Side): Promise<void> {
  if (!isTauri || !frame.w) return;
  const monitor = await currentMonitor();
  if (!monitor) return;
  const s = monitor.scaleFactor;
  const a = monitor.workArea;
  const left = a.position.x / s;
  const top = a.position.y / s;
  orb = {
    x: side.h === "right" ? left + a.size.width / s - EDGE - ORB_SIZE : left + EDGE,
    y: side.v === "bottom" ? top + a.size.height / s - EDGE - ORB_SIZE : top + EDGE,
  };
  await apply(frameFor(side, frame.w, frame.h));
}
