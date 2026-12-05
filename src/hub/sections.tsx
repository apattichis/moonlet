import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "./ui";

/*
 * A long page's parts: a heading for each, and a menu that stays in view, jumps to a part and marks the one you're
 * reading. The same on every page that has one.
 */

export type Part = readonly [id: string, name: string];

const part = (id: string) => document.getElementById(`sec-${id}`);

/** Go to a part. One that's a box of its own lights up for a moment: it can sit beside another. */
export function jumpTo(id: string) {
  const el = part(id);
  if (!el) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  if (el.classList.contains("sec-h")) return;
  el.classList.remove("sec-lit");
  void el.offsetWidth; // so it lights up again if it's still on
  el.classList.add("sec-lit");
}

export function Heading({ id, title, about, children }: { id: string; title: string; about: string; children?: ReactNode }) {
  return (
    <div className="sec-h s6" id={`sec-${id}`}>
      <h2>{title}</h2>
      <span>{about}</span>
      {children && <div className="sec-x">{children}</div>}
    </div>
  );
}

/**
 * Real tabs, in the same pill as `Jump`: one part on screen at a time. Arrow keys move between them. `children` sit at
 * the end of the bar (a search box).
 */
export function Tabs<T extends string>({ parts, at, onChange, label, children }: { parts: readonly (readonly [T, string])[]; at: T | null; onChange: (id: T) => void; label: string; children?: ReactNode }) {
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const i = parts.findIndex(([id]) => id === at);
    const next = parts[(i + by + parts.length) % parts.length][0];
    onChange(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };
  return (
    <nav className="jump tabs" aria-label={label}>
      <div role="tablist" onKeyDown={key}>
        {parts.map(([id, name]) => (
          <button key={id} role="tab" data-tab={id} aria-selected={at === id} tabIndex={at === id || (at === null && id === parts[0][0]) ? 0 : -1} className={at === id ? "on" : ""} onClick={() => onChange(id)}>
            {name}
          </button>
        ))}
      </div>
      {children}
    </nav>
  );
}

/** A search field: `/` or Ctrl F finds it from anywhere on the page, Esc clears it. */
export function Find({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const typing = e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable='true']");
      if ((e.key === "/" && !typing && !e.ctrlKey && !e.metaKey) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f")) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <label className="find">
      <Icon id="i-search" size={14} />
      <input
        ref={input}
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !value) return;
          e.preventDefault(); // clears the search, not the hub
          e.stopPropagation();
          onChange("");
        }}
      />
      {!value && <kbd>/</kbd>}
    </label>
  );
}

export function Jump({ parts }: { parts: readonly Part[] }) {
  const [at, setAt] = useState(parts[0]?.[0]);
  const ref = useRef<HTMLElement>(null);
  /** What you picked stays marked until you scroll on yourself. */
  const picked = useRef<string | null>(null);
  const ids = parts.map(([id]) => id).join();
  useEffect(() => {
    const box = ref.current?.closest<HTMLElement>(".main");
    if (!box) return;
    const list = ids.split(",");
    let frame = 0;
    const look = () => {
      frame = 0;
      if (picked.current && list.includes(picked.current)) return setAt(picked.current);
      // The last part whose top has reached the menu; at the very bottom, the last one.
      const line = (ref.current?.getBoundingClientRect().bottom ?? 0) + 48;
      const end = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
      const passed = list.filter((id) => (part(id)?.getBoundingClientRect().top ?? Infinity) <= line);
      // Two side by side start on the same line: the first of them is the one being read.
      const last = passed.at(-1);
      const row = last && passed.find((id) => Math.abs(part(id)!.getBoundingClientRect().top - part(last)!.getBoundingClientRect().top) < 2);
      setAt(end ? list[list.length - 1] : (row ?? list[0]));
    };
    const onScroll = () => (frame ||= requestAnimationFrame(look));
    const own = () => (picked.current = null);
    box.addEventListener("scroll", onScroll, { passive: true });
    box.addEventListener("wheel", own, { passive: true });
    box.addEventListener("touchmove", own, { passive: true });
    box.addEventListener("keydown", own);
    look();
    return () => {
      box.removeEventListener("scroll", onScroll);
      box.removeEventListener("wheel", own);
      box.removeEventListener("touchmove", own);
      box.removeEventListener("keydown", own);
      cancelAnimationFrame(frame);
    };
  }, [ids]);
  return (
    <nav className="jump" ref={ref} aria-label="On this page">
      <div>
        {parts.map(([id, name]) => (
          <button
            key={id}
            className={at === id ? "on" : ""}
            aria-current={at === id ? "true" : undefined}
            onClick={() => {
              picked.current = id;
              setAt(id);
              jumpTo(id);
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </nav>
  );
}
