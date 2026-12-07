import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../live";
import { keyName } from "../platform";

/** Markup drawn by viz.ts. Every value from your data in it is escaped there. */
export function Html({ html, className, style }: { html: string; className?: string; style?: CSSProperties }) {
  return <div className={className} style={style} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Icon({ id, size = 16 }: { id: string; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true">
      <use href={`#${id}`} />
    </svg>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return <button type="button" className={`sw${on ? " on" : ""}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

export function Row({ label, sub, children }: { label: string; sub?: string; children: ReactNode }) {
  return (
    <div className="row">
      <span className="rl">
        {label}
        {sub && <span>{sub}</span>}
      </span>
      {children}
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, className = "" }: { value: T; options: [T, string][]; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`seg ${className}`} role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? "on" : ""} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export interface Choice<T> {
  value: T;
  label: string;
  /** Quieter text after the label, such as a price. */
  note?: string;
}

/**
 * A dropdown in the hub's own style: the choice on a quiet button, the options in a list that floats above
 * everything (tiles clip what overflows them, so the list lives at the end of the page). Arrow keys move,
 * Enter picks, Escape or a click elsewhere closes it, and scrolling closes it so it never drifts.
 */
export function Select<T extends string | number>({ value, options, onChange, label }: { value: T; options: Choice<T>[]; onChange: (v: T) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [at, setAt] = useState<{ top: number; right: number; minWidth: number; maxWidth: number; up: boolean; height: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    // As wide as its widest option, and at least the button: right-aligned with it, never past the window's edges.
    const right = Math.max(8, innerWidth - r.right), maxWidth = innerWidth - right - 8;
    // Tall lists (24 hours) scroll inside themselves, as tall as the room below or above allows.
    const below = innerHeight - r.bottom - 14, above = r.top - 14;
    const tall = Math.min(options.length * 36 + 12, Math.max(below, above, 160));
    const up = tall > below && above > below;
    setAt({ top: up ? r.top - 6 - tall : r.bottom + 6, right, minWidth: Math.min(Math.max(r.width, 248), maxWidth), maxWidth, up, height: tall });
    setHi(Math.max(0, options.findIndex((o) => o.value === value)));
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !list.current?.contains(t)) setOpen(false);
    };
    const close = () => setOpen(false);
    // Scrolling the page closes the list so it never drifts; scrolling the list itself doesn't.
    const scrolled = (e: Event) => !list.current?.contains(e.target as Node) && close();
    document.addEventListener("pointerdown", away);
    document.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
    // Placed once per opening; the options don't change while it's open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelectorAll<HTMLElement>(".sel-o")[hi]?.scrollIntoView({ block: "nearest" });
  }, [open, hi, at]);

  const choose = (v: T) => {
    onChange(v);
    setOpen(false);
    button.current?.focus();
  };
  const key = (e: KeyboardEvent) => {
    const keys = ["ArrowDown", "ArrowUp", "Enter", " ", "Escape", "Home", "End"];
    if (!keys.includes(e.key)) return;
    if (!open) {
      if (e.key !== "Escape") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    e.preventDefault();
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown") setHi((i) => Math.min(options.length - 1, i + 1));
    else if (e.key === "ArrowUp") setHi((i) => Math.max(0, i - 1));
    else if (e.key === "Home") setHi(0);
    else if (e.key === "End") setHi(options.length - 1);
    else choose(options[hi].value);
  };

  return (
    <>
      <button ref={button} type="button" className={`sel${open ? " open" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)} onKeyDown={key}>
        <span className="sel-v">{current?.label ?? "Choose"}</span>
        {current?.note && <span className="sel-n">{current.note}</span>}
        <svg className="sel-c" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2.5 3.75 5 6.25l2.5-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open &&
        at &&
        createPortal(
          <div ref={list} className={`sel-list${at.up ? " up" : ""}`} role="listbox" aria-label={label} style={{ top: at.top, right: at.right, minWidth: at.minWidth, maxWidth: at.maxWidth, maxHeight: at.height }}>
            {options.map((o, i) => (
              <div
                key={String(o.value)}
                role="option"
                aria-selected={o.value === value}
                className={`sel-o${i === hi ? " hi" : ""}${o.value === value ? " on" : ""}`}
                onPointerEnter={() => setHi(i)}
                onClick={() => choose(o.value)}
              >
                <span className="sel-v">{o.label}</span>
                {o.note && <span className="sel-n">{o.note}</span>}
                <span className="sel-k">{o.value === value && <Icon id="i-check" size={14} />}</span>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

export function Kbd({ keys }: { keys: string[] }) {
  return (
    <span className="kbd">
      {keys.map((k) => (
        <kbd key={k}>{k === "`" ? <span className="tick">`</span> : keyName(k)}</kbd>
      ))}
    </span>
  );
}

/** A link to a web page, opened in your browser (the hub's window can't follow it itself). */
export function WebLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className={className}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        if (!isTauri) return;
        e.preventDefault();
        void invoke("open_url", { url: href }).catch(() => {});
      }}
    >
      {children}
    </a>
  );
}

/** A section of Settings: icon, title, then its rows. */
export function Section({ id, icon, title, about, className, children }: { id: string; icon: string; title: string; about: string; className: string; children: ReactNode }) {
  return (
    <section className={`tile ${className}`} id={`sec-${id}`}>
      <div className="st-h">
        <span className="ic">
          <Icon id={icon} size={15} />
        </span>
        {title}
      </div>
      <div className="st-a">{about}</div>
      {children}
    </section>
  );
}

/**
 * Draw a chart into an element, again whenever the element changes width (the
 * hub window is resizable), and again when `data` changes. `draw` gets `first`
 * so only the first draw animates.
 */
export function useDraw<T extends HTMLElement = HTMLDivElement>(draw: (el: T, first: boolean) => void, data?: unknown) {
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const el = useRef<T | null>(null);
  const drawn = useRef(false);
  const observer = useRef<ResizeObserver | null>(null);
  const redraw = (node: T, first: boolean) => {
    drawRef.current(node, first);
    drawn.current = true;
    // The element a tooltip belonged to is gone now, so it won't get its mouseleave.
    node.closest(".tile")?.querySelector<HTMLElement>(":scope > .tip")?.style.setProperty("opacity", "0");
  };
  // A callback ref, so a chart that appears later (after an empty state) is drawn too; it also disconnects on unmount.
  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    el.current = node;
    drawn.current = false;
    if (!node) return;
    let width = 0;
    observer.current = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (!w || w === width) return;
      width = w;
      requestAnimationFrame(() => el.current === node && redraw(node, !drawn.current));
    });
    observer.current.observe(node);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (drawn.current && el.current) redraw(el.current, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  return ref;
}
