/** Which screen corner the orb is closest to. Everything opens away from it. */
export interface Side {
  h: "left" | "right";
  v: "top" | "bottom";
}

/** Side plus the distance from those two screen edges. */
export interface Dock extends Side {
  dh: number;
  dv: number;
}

/** The orb's size. Every spacing that hangs off the orb derives from this. */
export const ORB_SIZE = 56;
/** Gap between the orb and the first card. */
export const ORB_GAP = 16;
/** Gap kept from the screen edge when the orb snaps to it. */
export const EDGE = 24;
/** Dropping the orb closer than this to an edge snaps it to EDGE. */
export const SNAP = 56;

/** Only the four offsets, so it works both as a style and as a Motion target. */
interface CornerStyle {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/** Absolute position measured from the orb's corner, mirrored for each side. */
export function corner(side: Side, x: number, y: number): CornerStyle {
  return {
    ...(side.h === "left" ? { left: x } : { right: x }),
    ...(side.v === "top" ? { top: y } : { bottom: y }),
  };
}

export function dockFromRect(r: DOMRect, vw: number, vh: number): Dock {
  const h = r.left + r.width / 2 < vw / 2 ? "left" : "right";
  const v = r.top + r.height / 2 < vh / 2 ? "top" : "bottom";
  const rawH = h === "left" ? r.left : vw - r.right;
  const rawV = v === "top" ? r.top : vh - r.bottom;
  const snap = (d: number) => Math.max(8, d < SNAP ? EDGE : d);
  return { h, v, dh: snap(rawH), dv: snap(rawV) };
}
