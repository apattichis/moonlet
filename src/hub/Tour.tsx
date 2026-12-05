import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isTauri } from "../live";
import { breaksAt, form, gather, KEY_SPEED, reducedMotion, warmDust } from "../moondust";
import { usePrefs, type PanelAction } from "../prefs";
import { caps } from "./keys";
import type { Binding } from "./shortcuts";
import { Html, Kbd } from "./ui";
import { LOGO, orb } from "./viz";
import "./tour.css";

/** The shortcuts as the core has them (you may have changed them), else the defaults. */
function useKeys() {
  const [keys, setKeys] = useState({ panel: "alt+Backquote", hub: "alt+KeyQ" });
  useEffect(() => {
    if (!isTauri) return;
    void invoke<Binding[]>("shortcut_list").then(
      (list) => setKeys((k) => ({ panel: list.find((b) => b.action === "panel")?.keys ?? k.panel, hub: list.find((b) => b.action === "hub")?.keys ?? k.hub })),
      () => {},
    );
  }, []);
  return { panel: caps(keys.panel), hub: caps(keys.hub) };
}

interface Step {
  art: ReactNode;
  title: string;
  text: ReactNode;
}

/**
 * Right after the welcome: an offer to look around, then four short steps (the orb, its cards, going to a chat, the
 * hub) and you're in. Arrow keys and Enter move through it; Esc leaves it at any point.
 */
export function Tour({ offer, onDone }: { offer: boolean; onDone: () => void }) {
  const keys = useKeys();
  // The panel's letters, with the Alt the panel's shortcut already holds (as Settings shows them).
  const letters = usePrefs().panelKeys;
  const panel = (a: PanelAction) => caps(`alt+${letters[a]}`);
  // From the welcome it first asks; from Settings it starts at once.
  const [at, setAt] = useState(offer ? -1 : 0);
  const big = useMemo(() => orb(132), []);
  const waiting = useMemo(() => orb(64, { count: 1 }), []);
  const small = useMemo(() => orb(84), []);

  const steps: Step[] = [
    {
      art: (
        <div className="tr-orbit">
          <span className="halo" />
          <Html html={big} />
          <div className="tr-tags">
            <span className="tr-tag"><img src={LOGO.claude} alt="" />Claude Code</span>
            <span className="tr-tag"><img src={LOGO.codex} alt="" />Codex</span>
            <span className="tr-tag"><img src={LOGO.cursor} alt="" />Grok Build</span>
          </div>
        </div>
      ),
      title: "Your agents, in orbit",
      text: "Every chat you run circles the orb as a little moon, one orbit per agent. One look tells you what's running.",
    },
    {
      art: (
        <div className="tr-ask">
          <div className="tr-mini"><Html html={waiting} /></div>
          <div className="tr-card">
            <div className="tr-c-top"><img src={LOGO.claude} alt="" /><b>billing-service</b><span>waiting</span></div>
            <div className="tr-c-text">Wants to run <code>npm run migrate</code></div>
            <div className="tr-c-act"><i>Deny</i><i className="on">Approve</i></div>
          </div>
        </div>
      ),
      title: "It taps you when one needs you",
      text: "Its moon stops at the top and a card slides out. Answer right there, or open the chat. When one finishes, you hear a soft chime.",
    },
    {
      art: (
        <div className="tr-jump">
          <div className="tr-keys"><Kbd keys={keys.panel} /></div>
          <div className="tr-rows">
            <span><img src={LOGO.claude} alt="" />billing-service<em>needs you</em></span>
            <span><img src={LOGO.codex} alt="" />mobile-app<em>9m</em></span>
            <span><img src={LOGO.cursor} alt="" />landing-page<em>done</em></span>
          </div>
        </div>
      ),
      title: "Jump to any chat",
      text: (
        <>
          <Kbd keys={keys.panel} /> takes you to the chat that needs you most. Keep holding and tap again to pick another; let go and you're there.
        </>
      ),
    },
    {
      art: <ClearDemo clear={panel("clear")} back={panel("back")} />,
      title: "Clear it, or bring it back",
      text: (
        <>
          With the panel open, <Kbd keys={panel("clear")} /> clears the chat you're on and moves to the next. <Kbd keys={panel("back")} /> brings back the last one you cleared.
        </>
      ),
    },
    {
      art: (
        <div className="tr-hub">
          <div className="tr-keys"><Kbd keys={keys.hub} /></div>
          <div className="tr-win">
            <div className="tr-side">{["Overview", "History", "Progress", "Agents", "Settings"].map((p, i) => <span key={p}><b>{i + 1}</b>{p}</span>)}</div>
            <div className="tr-main"><i /><i /><i /></div>
          </div>
        </div>
      ),
      title: "Your day, in the hub",
      text: (
        <>
          <Kbd keys={keys.hub} /> opens the hub: what's running, your flight to the Moon, your streak and medals. In it, 1 to 5 are its pages.
        </>
      ),
    },
  ];

  const last = steps.length;
  const next = () => (at >= last ? onDone() : setAt(at + 1));
  const back = () => setAt(Math.max(0, at - 1));

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // A focused button answers Enter itself.
      if (e.key === "Enter" && (e.target as HTMLElement).tagName === "BUTTON") return;
      if (e.key === "Escape") onDone();
      else if (e.key === "ArrowRight" || e.key === "Enter") next();
      else if (e.key === "ArrowLeft" && at > 0) back();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // The offer, and the end: the orb on its own.
  if (at < 0 || at >= last) {
    const end = at >= last;
    return (
      <div className="welcome tour">
        <div className="wl-in tr-in" key={end ? "end" : "offer"}>
          <div className="wl-orb tr-rise">
            <span className="halo" />
            <Html html={small} />
          </div>
          <h1 className="wl-h tr-rise d1">{end ? "That's it" : "You're all set"}</h1>
          <p className="wl-p tr-rise d2">
            {end ? "Moonlet stays quiet until something needs you. You can change any shortcut in Settings." : "Want a quick look around? Five short steps, about a minute."}
          </p>
          <div className="tr-f tr-rise d3">
            {end ? (
              <button className="btn solid" onClick={onDone}>Start using Moonlet</button>
            ) : (
              <>
                <button className="btn ghost" onClick={onDone}>Maybe later</button>
                <button className="btn solid" onClick={() => setAt(0)}>Show me around</button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const step = steps[at];
  return (
    <div className="welcome tour">
      <div className="wl-in tr-in">
        <div className="tr-stage" key={`art${at}`}>{step.art}</div>
        <div className="tr-copy" key={`copy${at}`}>
          <h1 className="wl-h tr-rise">{step.title}</h1>
          <p className="wl-p tr-rise d1">{step.text}</p>
        </div>
        <div className="tr-f tr-nav">
          <button className="btn ghost" onClick={at ? back : onDone}>{at ? "Back" : "Skip"}</button>
          <div className="tr-dots" aria-label={`Step ${at + 1} of ${last}`}>
            {steps.map((_, i) => <i key={i} className={i === at ? "on" : i < at ? "done" : ""} />)}
          </div>
          <button className="btn solid" onClick={next}>{at === last - 1 ? "Done" : "Next"}</button>
        </div>
      </div>
    </div>
  );
}

const CHATS = [
  { id: "billing", logo: LOGO.claude, name: "billing-service", sum: "Moving plans to usage-based pricing", time: "4m" },
  { id: "metrics", logo: LOGO.codex, name: "metrics-dashboard", sum: "Revenue chart is live", time: "done" },
  { id: "email", logo: LOGO.cursor, name: "email-flows", sum: "Welcome sequence is drafted", time: "done" },
  { id: "landing", logo: LOGO.cursor, name: "landing-page", sum: "Writing the pricing section", time: "6m" },
];
/** A row and the gap after it (px), as tour.css has them. */
const ROW = 46;
/** Away from the orb, the way a key sends a chat in the panel. */
const AWAY = -1;

/**
 * The panel's own clearing, played by itself: two finished chats cleared in a row turn into moondust (the same burst the
 * panel plays), the list closing up after each, then the last one comes back the way it does there, its dust coming
 * home. The key caps press as it happens.
 */
function ClearDemo({ clear, back }: { clear: string[]; back: string[] }) {
  const rows = useRef<Record<string, HTMLDivElement | null>>({});
  const [gone, setGone] = useState<string[]>([]);
  const [ring, setRing] = useState("metrics");
  const [keys, setKeys] = useState({ clear: false, x: false, back: false, u: false });
  const [quiet, setQuiet] = useState(false);

  useEffect(() => {
    warmDust();
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    const press = (k: Partial<typeof keys>) => setKeys((now) => ({ ...now, ...k }));
    const burst = (id: string) => {
      const el = rows.current[id];
      if (el && !reducedMotion()) {
        gather(el).burst(AWAY, KEY_SPEED, { x: 0, degrees: 0, alpha: 1 }, breaksAt(el.getBoundingClientRect(), AWAY));
        el.style.visibility = "hidden";
      }
      // As in the panel: the burst has its first frames to itself, then the list closes up.
      requestAnimationFrame(() => requestAnimationFrame(() => setGone((g) => [...g, id])));
    };
    const comeBack = (id: string) => {
      setGone((g) => g.filter((x) => x !== id));
      requestAnimationFrame(() => {
        const el = rows.current[id];
        if (!el) return;
        el.style.visibility = "";
        form(el, AWAY);
      });
    };
    const cycle = () => {
      // Back to the start, softly: everything in its place, the ring on the first finished chat.
      setQuiet(true);
      setGone([]);
      Object.values(rows.current).forEach((el) => el && (el.style.visibility = ""));
      setRing("metrics");
      at(700, () => setQuiet(false));
      at(1100, () => press({ clear: true }));
      at(1400, () => press({ x: true }));
      at(1520, () => { press({ x: false }); burst("metrics"); setRing("email"); });
      at(2350, () => press({ x: true }));
      at(2470, () => { press({ x: false }); burst("email"); setRing("landing"); });
      at(3000, () => press({ clear: false }));
      at(3900, () => press({ back: true }));
      at(4200, () => press({ u: true }));
      at(4320, () => { press({ u: false }); comeBack("email"); setRing("email"); });
      at(4900, () => press({ back: false }));
      at(7600, cycle);
    };
    cycle();
    return () => timers.forEach(clearTimeout);
  }, []);

  const shown = CHATS.filter((c) => !gone.includes(c.id));
  const ringAt = Math.max(0, shown.findIndex((c) => c.id === ring)) * ROW;
  return (
    <div className={`tr-clear${quiet ? " quiet" : ""}`}>
      <div className="tr-list">
        <span className="tr-ring" style={{ transform: `translateY(${ringAt}px)` }} />
        {CHATS.map((c) => (
          <div className={`tr-place${gone.includes(c.id) ? " shut" : ""}`} key={c.id}>
            <div className="tr-row" ref={(el) => void (rows.current[c.id] = el)}>
              <img src={c.logo} alt="" />
              <span className="tr-r-main">
                <span className="r-proj">{c.name}</span>
                <span className="r-sum">{c.sum}</span>
              </span>
              <span className={`r-time${c.time === "done" ? " tr-done" : ""}`}>{c.time}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="tr-pair">
        <span className={`tr-keys${keys.clear ? " held" : ""}${keys.x ? " tap" : ""}`}><Kbd keys={clear} /><small>Clear</small></span>
        <span className={`tr-keys${keys.back ? " held" : ""}${keys.u ? " tap" : ""}`}><Kbd keys={back} /><small>Bring back</small></span>
      </div>
    </div>
  );
}
