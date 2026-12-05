import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** You rest on something this long before its tip shows (ms): passing over it, or pulling it, shows nothing. */
const REST_MS = 420;

interface TipProps {
  text: string;
  children: ReactNode;
  className?: string;
  /** Only when the text doesn't fit, since a tip that repeats what you can read is in the way. */
  whenCut?: boolean;
  /** What you hover, in full: said first, and only when it doesn't fit. */
  name?: string;
}

/**
 * A hover tip drawn in the page, over everything in it. The orb's window stays on top of other windows and is
 * see-through, and Windows opens a native `title` tip behind such a window, under the orb and its orbits. This
 * one sits below what you hover (above it when there's no room), starts where that starts (or ends where it ends,
 * on the right half), and never leaves the window. A press or a scroll puts it away.
 */
export function Tip({ text, children, className, whenCut, name }: TipProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [tip, setTip] = useState<{ says: string; up: boolean; style: CSSProperties } | null>(null);
  const [resting, setResting] = useState(false);
  const hide = () => {
    setResting(false);
    setTip(null);
  };
  useEffect(() => {
    if (!resting) return;
    const show = () => {
      const el = ref.current;
      if (!el) return;
      const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
      const says = whenCut ? (cut ? text : "") : [cut && name, text].filter(Boolean).join("\n");
      if (!says) return;
      const r = el.getBoundingClientRect();
      const up = r.bottom + 64 > innerHeight;
      const left = Math.max(8, r.left), right = Math.max(8, innerWidth - r.right);
      const side = r.left + r.right < innerWidth ? { left, maxWidth: Math.min(260, innerWidth - left - 8) } : { right, maxWidth: Math.min(260, innerWidth - right - 8) };
      setTip({ says, up, style: { ...side, top: up ? r.top - 4 : r.bottom + 4 } });
    };
    const soon = setTimeout(show, REST_MS);
    addEventListener("pointerdown", hide, true);
    addEventListener("wheel", hide, true);
    return () => {
      clearTimeout(soon);
      removeEventListener("pointerdown", hide, true);
      removeEventListener("wheel", hide, true);
    };
  }, [resting, text, name, whenCut]);
  return (
    <span ref={ref} className={className} onMouseEnter={() => setResting(true)} onMouseLeave={hide} aria-label={[name, text].filter(Boolean).join(". ")}>
      {children}
      {tip &&
        createPortal(
          <span className={`tip${tip.up ? " up" : ""}`} style={tip.style} role="tooltip">
            {tip.says}
          </span>,
          document.body,
        )}
    </span>
  );
}
