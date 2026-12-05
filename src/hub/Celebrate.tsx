import "./celebrate.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { MASCOT } from "../mascot";
import type { Sound } from "../prefs";
import { chime } from "../sound";
import { medalSvg, metalOf } from "./medalArt";
import { FAMILIES, TIER_NAMES, type Medal } from "./medals";
import { Html } from "./ui";

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const BRAND = ["#6E9CF5", "#C9DBFF", "#DCE3F0", "#F5A524", "#52C47E", "#FF8A70"];

/**
 * A burst of confetti from the medal and two cannons from the bottom corners, for under three seconds. It
 * draws on one canvas and stops for good, so the moment costs nothing once it has passed.
 */
function Confetti({ colors }: { colors: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (reduced.matches) return;
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const W = innerWidth, H = innerHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    ctx.scale(dpr, dpr);
    type P = { x: number; y: number; vx: number; vy: number; r: number; vr: number; w: number; h: number; c: string; round: boolean; tilt: number };
    const parts: P[] = [];
    const add = (x: number, y: number, angle: number, spread: number, speed: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const a = angle + (Math.random() - 0.5) * spread;
        const v = speed * (0.55 + Math.random() * 0.6);
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3, w: 5 + Math.random() * 6, h: 3 + Math.random() * 4, c: colors[i % colors.length], round: Math.random() < 0.25, tilt: Math.random() * Math.PI });
      }
    };
    add(W / 2, H * 0.36, -Math.PI / 2, 2.4, 15, 110);
    add(0, H, -Math.PI / 3.1, 0.5, 22, 55);
    add(W, H, -Math.PI + Math.PI / 3.1, 0.5, 22, 55);
    const LIFE = 2800, FADE = 700;
    const t0 = performance.now();
    let last = t0;
    let frame = 0;
    const step = (now: number) => {
      const dt = Math.min(2.5, (now - last) / 16.67);
      last = now;
      const age = now - t0;
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = age > LIFE - FADE ? Math.max(0, (LIFE - age) / FADE) : 1;
      for (const p of parts) {
        p.vy += 0.34 * dt;
        p.vx *= Math.pow(0.986, dt);
        p.vy *= Math.pow(0.986, dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.r += p.vr * dt;
        p.tilt += 0.12 * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.fillStyle = p.c;
        if (p.round) {
          ctx.beginPath();
          ctx.arc(0, 0, p.h * 0.6, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // A paper strip turning over: its height swings with the tilt.
          ctx.fillRect(-p.w / 2, (-p.h / 2) * Math.cos(p.tilt), p.w, p.h * Math.cos(p.tilt));
        }
        ctx.restore();
      }
      if (age < LIFE) frame = requestAnimationFrame(step);
      else ctx.clearRect(0, 0, W, H);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [colors]);
  return <canvas ref={ref} className="cel-confetti" aria-hidden="true" />;
}

/** Which new tier leads the moment: gold before silver before bronze, a hidden medal above all. */
function lead(list: Medal[], keys: string[]) {
  const fresh = new Set(keys.map((k) => k.split(":")[0]));
  return list.filter((m) => fresh.has(m.id)).sort((a, b) => (b.hidden ? 4 : b.level) - (a.hidden ? 4 : a.level))[0];
}

/**
 * The earning moment: the medal flips in and catches the light, confetti, and what you did to earn it.
 * Several at once (your first visit, or a big day) lead with the best and offer the rest on Progress.
 */
export function Celebrate({ list, keys, first, sound, onShare, onSeeAll, onClose }: { list: Medal[]; keys: string[]; first: boolean; sound: Sound; onShare: (m: Medal) => void; onSeeAll: () => void; onClose: () => void }) {
  const m = lead(list, keys);
  // Its sound, timed so the sparkle lands as the medal turns to face you.
  useEffect(() => {
    if (!m) return;
    const t = setTimeout(() => chime("medal", sound), 350);
    return () => clearTimeout(t);
    // Once, as the moment begins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback((then?: () => void) => {
    setClosing(true);
    setTimeout(() => {
      onCloseRef.current();
      then?.();
    }, 220);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  const art = useMemo(() => (m ? medalSvg(m, 200, { sheen: true }) : ""), [m]);
  const colors = useMemo(() => (m ? [metalOf(m).hi, metalOf(m).mid, metalOf(m).glow, ...BRAND] : BRAND), [m]);
  if (!m) return null;
  const others = new Set(keys.map((k) => k.split(":")[0])).size - 1;
  const metal = metalOf(m);
  const tier = m.hidden ? "A hidden medal" : `${TIER_NAMES[m.level - 1]}, ${m.tiers[m.level - 1].label}`;
  const fam = FAMILIES.find((f) => f.id === m.family)!;

  return (
    <div className={`cel${closing ? " out" : ""}`} role="dialog" aria-label={`New medal: ${m.name}`} style={{ "--glow": metal.glow, "--tier": metal.hi } as CSSProperties}>
      <div className="cel-scrim" onClick={() => close()} />
      <Confetti colors={colors} />
      <div className="cel-box">
        <div className="cel-stage">
          <span className="cel-rays" />
          <span className="cel-halo" />
          <Html className="cel-medal" html={art} />
          <img className="cel-mascot" src={MASCOT.cheer} alt="" draggable={false} />
        </div>
        <div className="cel-k">{first ? "Your medals are here" : "You earned a new medal"}</div>
        <h2 className="cel-n">{m.name}</h2>
        <div className="cel-t">{tier}</div>
        {m.best && <div className="cel-best">{m.best}</div>}
        <p className="cel-why">{first && others > 0 ? `Made from your history so far: you've already earned ${others + 1} medals. This is the best of them.` : m.why}</p>
        <div className="cel-b">
          <button className="btn solid" onClick={() => close(() => onShare(m))}>
            Share
          </button>
          {others > 0 ? (
            <button className="btn ghost" onClick={() => close(onSeeAll)}>
              See all {others + 1}
            </button>
          ) : (
            <button className="btn ghost" onClick={() => close(onSeeAll)}>
              See {fam.name.toLowerCase()} medals
            </button>
          )}
        </div>
        <button className="cel-done" onClick={() => close()}>
          Done
        </button>
      </div>
    </div>
  );
}
