import { AnimatePresence, motion, type Variants } from "motion/react";
import { useState } from "react";
import { corner, ORB_GAP, ORB_SIZE, type Side } from "../dock";
import { spring } from "../theme";
import { cardHeight } from "../asks";
import type { Notice } from "../types";
import { NoticeCard } from "./NoticeCard";

export type ExitMode = "fold" | "dismiss";

/** Cards start this far from the orb's corner (orb + gap). */
export const STACK_OFFSET = ORB_SIZE + ORB_GAP;
const PEEK = 10;
const GAP = 8;
const EASE_IN: [number, number, number, number] = [0.4, 0, 0.6, 1];

interface ExitCustom {
  mode: ExitMode;
  /** +1 when cards open downward, -1 when they open upward. */
  dir: number;
}

const exitVariants: Variants = {
  exit: ({ mode, dir }: ExitCustom) =>
    mode === "fold"
      ? { opacity: 0, y: -dir * 40, scale: 0.4, transition: { duration: 0.26, ease: EASE_IN } }
      : { opacity: 0, x: 24, transition: { duration: 0.2 } },
};

/** Height of the stack area, used to size the desktop window. */
export function stackHeight(notices: Notice[], fanned: boolean): number {
  const hs = notices.map(cardHeight);
  if (!hs.length) return 0;
  if (fanned) return hs.reduce((a, h) => a + h, 0) + GAP * (hs.length - 1);
  return hs[0] + Math.min(hs.length - 1, 2) * PEEK;
}

interface NoticeStackProps {
  notices: Notice[];
  side: Side;
  now: number;
  exitMode: ExitMode;
  /** When the cards fold back into the orb (ms); undefined while a request waits to be answered. */
  foldMs?: number;
  onOpen: (sessionId: string) => void;
  onAnswer: (sessionId: string, requestId: number | undefined, allow: boolean) => void;
  onHoverChange: (hovering: boolean) => void;
}

export function NoticeStack({ notices, side, now, exitMode, foldMs, onOpen, onAnswer, onHoverChange }: NoticeStackProps) {
  const [fanned, setFanned] = useState(false);
  // Bumped when the pointer leaves, so the countdown restarts in step with the fold timer.
  const [hoverEpoch, setHoverEpoch] = useState(0);
  const dir = side.v === "top" ? 1 : -1;
  const heights = notices.map(cardHeight);
  const front = heights[0] ?? 0;

  let acc = 0;
  const fanY = heights.map((h) => {
    const y = acc;
    acc += h + GAP;
    return y;
  });

  const hover = (on: boolean) => {
    setFanned(on && notices.length > 1);
    if (!on) setHoverEpoch((n) => n + 1);
    onHoverChange(on);
  };

  const custom: ExitCustom = { mode: exitMode, dir };

  return (
    <div
      className="stack"
      style={{ ...corner(side, 0, STACK_OFFSET), height: stackHeight(notices, fanned) }}
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
    >
      <AnimatePresence custom={custom}>
        {notices.map((n, i) => {
          const behind = !fanned && i > 0;
          return (
            <motion.div
              key={n.id}
              className="stack-item"
              style={{ ...corner(side, 0, 0), zIndex: notices.length - i, transformOrigin: dir > 0 ? "50% 100%" : "50% 0%" }}
              custom={custom}
              variants={exitVariants}
              // Slides out of the orb's direction with a spring.
              initial={{ opacity: 0, y: -dir * 14, scale: 0.94 }}
              animate={{
                opacity: behind ? (i > 2 ? 0 : 1 - i * 0.18) : 1,
                y: dir * (fanned ? fanY[i] : i * PEEK),
                scale: behind ? 1 - i * 0.05 : 1,
                height: behind ? front : heights[i],
              }}
              exit="exit"
              transition={{ ...spring, opacity: { duration: 0.18 } }}
            >
              <NoticeCard
                notice={n}
                now={now}
                behind={behind}
                countdown={i === 0 && foldMs ? { key: `${n.id}-${hoverEpoch}-${foldMs}`, ms: foldMs } : undefined}
                onOpen={onOpen}
                onAnswer={onAnswer}
              />
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
