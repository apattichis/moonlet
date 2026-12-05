import { motion } from "motion/react";
import { corner, ORB_SIZE, type Side } from "../dock";
import { reducedMotion } from "../moondust";
import type { Moment } from "../streak";
import { spring, type ThemeName } from "../theme";
import { Moon } from "./Moon";
import { TrailThumb } from "./Trail";

/** Drawn this long before it moves (ms). */
export const SETTLE_MS = 110;

/** Today's moment, beside the orb: the moon fills, the day turns over, and what it brought. A click opens Progress. */
export function StreakPill({ moment: m, side, theme, onOpen, onHover }: { moment: Moment; side: Side; theme: ThemeName; onOpen: () => void; onHover: (on: boolean) => void }) {
  const away = side.h === "right" ? 1 : -1;
  const still = reducedMotion();
  return (
    <motion.button
      className={`streak-pill${m.full ? " full" : ""}`}
      style={corner(side, ORB_SIZE + 10, (ORB_SIZE - 48) / 2)}
      initial={{ opacity: 0.001, x: still ? 0 : away * 26, scale: still ? 1 : 0.82 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: still ? 0 : away * 18, scale: still ? 1 : 0.9, transition: { duration: 0.24, ease: [0.4, 0, 1, 1] } }}
      // Drawn first, too faint to see; then it moves, so its first frame never lands in the slide.
      transition={{ ...spring, delay: SETTLE_MS / 1000 }}
      onClick={onOpen}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      aria-label={`Day ${m.day}. ${m.line}`}
    >
      {m.trail && !m.full ? <TrailThumb id={m.trail.id} theme={theme} size={32} /> : <Moon day={m.day} from={m.day - 1} size={28} />}
      <span className="sp-t">
        <span className="sp-day">
          Day{" "}
          <span className="sp-n">
            <motion.span key={m.day} initial={still ? false : { y: "0.9em", opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.3 + SETTLE_MS / 1000 }}>
              {m.day}
            </motion.span>
          </span>
        </span>
        <span className="sp-l">{m.line}</span>
      </span>
    </motion.button>
  );
}
