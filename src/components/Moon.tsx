import { useEffect, useId, useState } from "react";
import { animate } from "motion/react";
import { reducedMotion } from "../moondust";
import { moonPath, phase } from "../streak";
import { FREEZE_EVERY } from "../hub/model";

/** The streak's moon: how full it is today. `from` (a day): it fills from there as it appears. */
export function Moon({ day, from, size = 16, className }: { day: number; from?: number; size?: number; className?: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  const lit = phase(day) / FREEZE_EVERY;
  // A full moon empties before it starts over, so the next day fills from new.
  const start = from === undefined ? lit : phase(from) === FREEZE_EVERY ? 0 : phase(from) / FREEZE_EVERY;
  const [now, setNow] = useState(start);
  useEffect(() => {
    if (from === undefined || reducedMotion()) return setNow(lit);
    const a = animate(start, lit, { duration: 1.1, delay: 0.35, ease: [0.3, 0, 0.2, 1], onUpdate: setNow });
    return () => a.stop();
  }, [from, lit, start]);
  return (
    <svg className={`streak-moon${lit >= 1 ? " full" : ""}${className ? ` ${className}` : ""}`} width={size} height={size} viewBox="-11 -11 22 22" aria-hidden="true">
      <defs>
        <radialGradient id={id} cx="38%" cy="32%" r="78%">
          <stop offset="0" style={{ stopColor: "var(--moon-a)" }} />
          <stop offset="1" style={{ stopColor: "var(--moon-b)" }} />
        </radialGradient>
      </defs>
      <circle r="10" className="streak-moon-dark" />
      <path d={moonPath(now, 10)} fill={`url(#${id})`} />
    </svg>
  );
}
