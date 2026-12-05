import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { breaksAt, gather, KEY_SPEED, reducedMotion, type Dust } from "../moondust";

/** Pulled this far it snaps by itself (px), well inside the panel: past its edge the mouse belongs to what's behind. */
export const SNAP = 104;
/** Let go this far out, or this fast (px a second), and it goes too. */
export const FAR_ENOUGH = 58;
export const FLICK = 620;
/** Moving less than this is a click. */
const CLICK = 6;
/** It gives like elastic: this much of the pull shows, so the row stays in view until it snaps. */
const GIVE = 0.4;

/** Whether letting go here clears it. */
export const clears = (dx: number, speed: number) => Math.abs(dx) >= FAR_ENOUGH || (Math.abs(dx) > 18 && Math.abs(speed) > FLICK && Math.sign(dx) === Math.sign(speed));

interface ClearableProps {
  /** False: it only opens (it's working, or needs you). */
  can: boolean;
  className: string;
  style?: CSSProperties;
  /** The chat, and the request it has (keys answer only what you've seen). */
  chat?: string;
  request?: number;
  /** Which way a key sends it: away from the orb. */
  away: 1 | -1;
  onOpen: () => void;
  onClear: () => void;
  children: ReactNode;
}

/**
 * A chat you can pull away. It follows the mouse, tilts, and its dot brightens; past a point it snaps and turns
 * into moondust (moondust.ts). Let go early and it springs back. Delete and Alt+X do the same.
 */
export function Clearable({ can, className, style, chat, request, away, onOpen, onClear, children }: ClearableProps) {
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const full = SNAP * GIVE;
  const rotate = useTransform(x, [-full, 0, full], [-1.4, 0, 1.4]);
  const opacity = useTransform(x, [-full, 0, full], [0.7, 1, 0.7]);
  const pull = useTransform(x, (v) => Math.min(1, Math.abs(v) / full));
  const grab = useRef<{ x: number; y: number; moved: boolean; last: number; at: number; speed: number } | null>(null);
  const gone = useRef(false);
  /** Its dust, made ready as you press, while nothing moves and the row is where it belongs. */
  const dust = useRef<Dust | null>(null);
  const soon = useRef(0);
  const unready = () => {
    cancelAnimationFrame(soon.current);
    dust.current = null;
  };

  const clear = (dir: number, speed: number, at?: { x: number; y: number }) => {
    if (gone.current) return;
    gone.current = true;
    grab.current = null;
    const el = ref.current;
    // The keys pass it by from here on (keyboard.ts).
    if (el) el.dataset.gone = "";
    if (el && !reducedMotion()) {
      (dust.current ?? gather(el)).burst(dir, speed, { x: x.get(), degrees: rotate.get(), alpha: opacity.get() }, at);
      el.style.visibility = "hidden";
      // The burst has its first frames to itself; the list hears right after.
      requestAnimationFrame(() => requestAnimationFrame(onClear));
    } else onClear();
  };
  const back = () => {
    unready();
    void animate(x, 0, { type: "spring", stiffness: 420, damping: 26, mass: 0.7 });
  };

  const down = (e: PointerEvent) => {
    if (!can || e.button !== 0 || (e.target as HTMLElement).closest(".btn")) return;
    x.stop();
    grab.current = { x: e.clientX - x.get() / GIVE, y: e.clientY, moved: false, last: e.clientX, at: e.timeStamp, speed: 0 };
    unready();
    if (!reducedMotion()) soon.current = requestAnimationFrame(() => void (ref.current && x.get() === 0 && (dust.current = gather(ref.current))));
  };
  const move = (e: PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    const dx = e.clientX - g.x;
    if (!g.moved) {
      if (Math.abs(dx) < CLICK || Math.abs(dx) < Math.abs(e.clientY - g.y)) return;
      g.moved = true;
      // Minus the bit that told a pull from a click, so it starts to move without a jump.
      g.x += Math.sign(dx) * CLICK;
      ref.current?.setPointerCapture(e.pointerId);
    }
    const out = e.clientX - g.x;
    const dt = e.timeStamp - g.at;
    if (dt > 0) g.speed = 0.6 * g.speed + 0.4 * ((e.clientX - g.last) / dt) * 1000;
    (g.last = e.clientX), (g.at = e.timeStamp);
    x.set(out * GIVE);
    if (Math.abs(out) >= SNAP) clear(Math.sign(out), g.speed, { x: e.clientX, y: e.clientY });
  };
  // A press that moved isn't a click, wherever it ends.
  const dragged = useRef(false);
  const up = (e: PointerEvent) => {
    const g = grab.current;
    grab.current = null;
    if (!g?.moved) return g ? unready() : undefined;
    dragged.current = true;
    setTimeout(() => (dragged.current = false), 0);
    const still = e.timeStamp - g.at > 90;
    const speed = still ? 0 : g.speed;
    const out = x.get() / GIVE;
    if (e.type === "pointerup" && clears(out, speed)) clear(Math.sign(out), speed, { x: e.clientX, y: e.clientY });
    else back();
  };
  const key = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen();
    } else if (can && (e.key === "Delete" || e.key === "Backspace")) clear(away, KEY_SPEED, breaksAt(e.currentTarget.getBoundingClientRect(), away));
  };

  return (
    <motion.div
      ref={ref}
      className={`${className}${can ? " clearable" : ""}`}
      style={{ ...style, x, rotate, opacity, ["--pull" as string]: pull }}
      role="button"
      tabIndex={0}
      data-chat={chat}
      data-request={request}
      aria-keyshortcuts={can ? "Delete" : undefined}
      onClick={() => !dragged.current && !gone.current && onOpen()}
      onKeyDown={key}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
    >
      {children}
    </motion.div>
  );
}

/** A place in the list that glides open and closed as chats come and go; by keyboard, as fast as your fingers. */
export function Place({ children, fast }: { children: ReactNode; fast?: boolean }) {
  const ease = [0.22, 1, 0.36, 1] as const;
  return (
    <motion.div
      className="place"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      // It waits a beat, so the burst is seen where the chat was, then closes the gap in one glide.
      exit={{ height: 0, opacity: 0, transition: { height: fast ? { delay: 0.07, duration: 0.2, ease } : { delay: 0.11, duration: 0.5, ease }, opacity: { duration: 0.16 } } }}
      transition={{ height: { duration: fast ? 0.2 : 0.42, ease }, opacity: { duration: fast ? 0.14 : 0.24 } }}
    >
      {children}
    </motion.div>
  );
}
