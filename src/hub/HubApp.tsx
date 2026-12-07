import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { mark } from "../brand";
import { useNow, useOnBattery, useResolvedTheme } from "../hooks";
import { isTauri } from "../live";
import { ambient, breathing, LOW_POWER_FPS, ripple, rotating, sleeping, turning } from "../motion";
import { REPO } from "../links";
import { HUB_FOCUS, HUB_HERE } from "../nudges";
import { soundNow, usePrefs } from "../prefs";
import { AGENT_NAMES } from "../types";
import { warmMascot } from "../mascot";
import { Celebrate } from "./Celebrate";
import { FirstRun } from "./FirstRun";
import { Tour } from "./Tour";
import { markSeen, medals, unseen, type Medal } from "./medals";
import { Agents } from "./pages/Agents";
import { History } from "./pages/History";
import { Overview } from "./pages/Overview";
import { Progress } from "./pages/Progress";
import { Settings } from "./pages/Settings";
import { ShareStudio } from "./ShareStudio";
import { SPRITE } from "./sprite";
import { Html, Icon, WebLink } from "./ui";
import { dateKey } from "./model";
import { useHub, type Hub } from "./useHub";
import { Wrapped } from "./wrapped/Wrapped";
import { ENOUGH_DAYS, loadYear, ONBOARDING_KEY, season, seenKey } from "./wrapped/year";

type Page = "overview" | "history" | "progress" | "agents" | "settings" | "welcome";
/** Now, what happened, what you're building toward, then the setup: settings last, as in every desktop app. */
const NAV: [Page, string, string][] = [
  ["overview", "Overview", "i-orbit"],
  ["history", "History", "i-today"],
  ["progress", "Progress", "i-crown"],
  ["agents", "Agents", "i-agents"],
  ["settings", "Settings", "i-gear"],
];
const PAGES: string[] = ["overview", "history", "progress", "agents", "settings", "welcome"];

/** How long the hub settles before a medal's moment begins. */
const CELEBRATE_AFTER_MS = 700;

const toPage = (asked: string | null | undefined): Page => (asked && PAGES.includes(asked) ? (asked as Page) : "overview");

/** What the hub was opened for: set by the core when it opens the hub, or `?page=` in the browser preview. */
const asked = () => (window as unknown as { __MOONLET_PAGE__?: string }).__MOONLET_PAGE__ ?? new URLSearchParams(location.search).get("page");
/** The page to open on. "wrapped" (your year in review) opens over Overview. */
const initialPage = () => toPage(asked());

/** One tooltip per tile, kept inside the tile's edges. Delegated, so pictures drawn later get it too. */
function useTileTips() {
  useEffect(() => {
    const over = (e: MouseEvent) => {
      const el = (e.target as Element).closest?.<HTMLElement | SVGElement>(".tile [data-tip]");
      if (!el) return;
      const tile = el.closest<HTMLElement>(".tile")!;
      let tip = tile.querySelector<HTMLElement>(":scope > .tip");
      if (!tip) {
        tip = document.createElement("div");
        tip.className = "tip";
        tile.appendChild(tip);
      }
      tip.innerHTML = el.dataset.tip ?? "";
      const t = tile.getBoundingClientRect(), r = el.getBoundingClientRect(), half = tip.offsetWidth / 2;
      tip.style.left = Math.min(t.width - half - 8, Math.max(half + 8, r.left - t.left + r.width / 2)) + "px";
      tip.style.top = r.top - t.top - 4 + "px";
      tip.style.opacity = "1";
      const hide = () => (tip!.style.opacity = "0");
      el.addEventListener("mouseleave", hide, { once: true });
    };
    document.addEventListener("mouseover", over);
    return () => document.removeEventListener("mouseover", over);
  }, []);
}

/** True while the hub is in front. Each time it comes to the front, the orb's nudges hear about it (their reward). */
function useAttention() {
  const [here, setHere] = useState(() => document.hasFocus() && !document.hidden);
  useEffect(() => {
    if (!here) return;
    localStorage.setItem(HUB_FOCUS, String(Date.now()));
    // While it stays in front, the orb's cards hold back (src/nudges.ts).
    const beat = () => localStorage.setItem(HUB_HERE, String(Date.now()));
    beat();
    const t = setInterval(beat, 60_000);
    return () => clearInterval(t);
  }, [here]);
  useEffect(() => {
    const update = () => setHere(document.hasFocus() && !document.hidden);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return here;
}

/** The sidebar's one-line connection summary. */
function connection(hub: Hub): [ok: boolean, text: string] {
  if (!hub.agents) return [true, "Checking agents"];
  const on = hub.agents.filter((a) => a.connected);
  if (on.length > 1) return [true, on.length === hub.agents.length ? "All agents connected" : `${on.length} agents connected`];
  if (on.length) return [true, `${AGENT_NAMES[on[0].agent]} connected`];
  return [false, "No agents connected"];
}

export function HubApp() {
  const prefs = usePrefs();
  const theme = useResolvedTheme(prefs.theme);
  const hub = useHub();
  const [page, setPage] = useState<Page>(initialPage);
  // After the welcome: the short look around (Tour.tsx), before the hub opens.
  const [touring, setTouring] = useState<"welcome" | "settings" | null>(null);
  // While the welcome and its tour are on, the orb holds its year-recap card (wrappedMoment.ts).
  useEffect(() => {
    if (page !== "welcome") return;
    const mark = () => localStorage.setItem(ONBOARDING_KEY, String(Date.now()));
    mark();
    const t = setInterval(mark, 60_000);
    return () => {
      clearInterval(t);
      localStorage.removeItem(ONBOARDING_KEY);
    };
  }, [page]);
  const main = useRef<HTMLElement>(null);
  // Every page opens at its top, however far down the last one was.
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [page]);
  // The share studio: your week, or one medal.
  const [studio, setStudio] = useState<{ medal?: Medal } | null>(null);
  // Your year in review, over the page (src/hub/wrapped): the year it's about.
  const [wrapped, setWrapped] = useState<number | null>(() => (asked() === "wrapped" ? season().year : null));
  const openWrapped = () => setWrapped(season().year);
  useTileTips();
  // Ambient motion (orbits, stars, the live ping, a waiting glow) runs only while an agent works or waits
  // and the hub is in front; otherwise the hub holds still and draws nothing (src/motion.ts). The welcome is
  // the exception: its orb turns from the first moment, before any agent is connected.
  const attention = useAttention();
  const busy = hub.live.sessions.some((s) => s.status === "working" || s.status === "needs-you");
  const root = useRef<HTMLDivElement>(null);
  const lowPower = useOnBattery() && prefs.batterySaver;
  useLayoutEffect(() => {
    if (!attention || (!busy && page !== "welcome") || !root.current) return;
    return ambient(root.current, [
      ...turning,
      breathing(".stars i", 4000, 0.15, 0.7, 700),
      ripple(".live-dot:not(.still) i", 1800, 3.3),
      breathing(".lv-dot i", 1800, 0, 1),
      rotating(".halo", 26_000),
    ], { fps: lowPower ? LOW_POWER_FPS : undefined });
    // The welcome page and the main layout are different roots.
  }, [attention, busy, page === "welcome", lowPower]);
  // While nothing works, the resting moonlet sleeps visibly, only with the hub in front: two slow loops stepped 20
  // times a second, plenty for a breath, so the page stays asleep between steps.
  useLayoutEffect(() => {
    if (!attention || busy || page === "welcome" || !root.current) return;
    return ambient(root.current, sleeping, { fps: 20 });
  }, [attention, busy, page === "welcome"]);

  // By keyboard: 1 to 5 are the pages, top to bottom, and Esc closes the hub. Not while you type, or with a sheet open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || document.querySelector('[role="dialog"]')) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      const to = /^Digit([1-5])$/.exec(e.code);
      if (to && page !== "welcome") setPage(NAV[Number(to[1]) - 1][0]);
      else if (e.key === "Escape" && isTauri) void invoke("close_hub").catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page]);

  // A tier earned since you last looked plays its moment the next time the hub is in front (never over the welcome).
  // Worked out once for every page (and again at midnight, when "today" changes even with nothing new).
  const day = dateKey(new Date(useNow(60_000)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const streak = useMemo(() => hub.days.streakInfo(), [hub.days, day]);
  const list = useMemo(() => medals(hub.days, prefs, streak), [hub.days, prefs, streak]);
  const [party, setParty] = useState<{ keys: string[]; first: boolean } | null>(null);
  useEffect(() => {
    if (!attention || page === "welcome" || party || studio || wrapped !== null || !hub.days.all.length) return;
    // A beat after the page has drawn: a page and confetti in the same frame would cost the moment its start.
    const t = setTimeout(() => {
      const keys = unseen(list);
      if (keys.length) setParty({ keys, first: localStorage.getItem("moonlet.medals.seen") === null });
    }, CELEBRATE_AFTER_MS);
    return () => clearTimeout(t);
  }, [attention, page, list, party, studio, wrapped, hub.days.all.length]);
  useEffect(warmMascot, []);
  const endParty = () => {
    markSeen(list);
    setParty(null);
  };

  useEffect(() => {
    document.documentElement.classList.toggle("light", theme === "light");
  }, [theme]);
  useEffect(() => {
    if (!isTauri) return;
    // The window was created hidden; show it once the first frame is drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => void invoke("hub_drawn").catch(() => getCurrentWindow().show())));
    const off = listen<string>("hub:navigate", (e) => {
      setPage(toPage(e.payload));
      if (e.payload === "wrapped") setWrapped(season().year);
    });
    return () => void off.then((f) => f());
  }, []);

  const win = isTauri ? getCurrentWindow() : null;
  const controls = (
    <div className="wc">
      <button aria-label="Minimize" onClick={() => void win?.minimize()}>
        <svg width="10" height="10"><path d="M1 5h8" stroke="currentColor" strokeWidth="1.2" /></svg>
      </button>
      <button aria-label="Maximize" onClick={() => void win?.toggleMaximize()}>
        <svg width="10" height="10"><rect x="1.5" y="1.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
      </button>
      <button className="close" aria-label="Close" onClick={() => void win?.close()}>
        <svg width="10" height="10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
      </button>
    </div>
  );
  const sprite = <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: SPRITE }} />;

  if (page === "welcome") {
    return (
      <div className="win hub solo" ref={root}>
        {sprite}
        <div className="drag full" data-tauri-drag-region />
        {controls}
        {touring ? (
          <Tour
            offer={touring === "welcome"}
            onDone={() => {
              setPage(touring === "settings" ? "settings" : "overview");
              setTouring(null);
              // Installed in the season: from the welcome's tour straight into your year, when there's a year to show
              // (a first install with little history gets no "not enough yet" before it has started).
              const s = season();
              if (touring === "welcome" && s.open && s.ready && !localStorage.getItem(seenKey(s.year))) {
                void loadYear(s.year).then((y) => y.days.length >= ENOUGH_DAYS && !localStorage.getItem(seenKey(s.year)) && setWrapped(s.year), () => {});
              }
            }}
          />
        ) : (
          <FirstRun hub={hub} onDone={() => setTouring("welcome")} />
        )}
      </div>
    );
  }

  const [ok, conn] = connection(hub);
  return (
    <div className="win hub" ref={root}>
      {sprite}
      <aside className="side" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region>
          <Html html={mark()} className="brand-mark" />
          moonlet
        </div>
        <nav>
          {NAV.map(([id, label, icon]) => (
            <button key={id} className={`nav${page === id ? " on" : ""}`} aria-current={page === id ? "page" : undefined} onClick={() => setPage(id)}>
              <Icon id={icon} />
              {label}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <button className="conn" onClick={() => setPage("agents")}>
            <span className={ok ? "ok" : "ok off"} />
            {conn}
          </button>
          <div className="ver">
            <span>v{__APP_VERSION__}</span>
            <WebLink href={REPO}>GitHub</WebLink>
          </div>
        </div>
      </aside>
      <main className="main" ref={main}>
        <div className="drag" data-tauri-drag-region />
        {controls}
        <div className="main-in" key={page}>
          {page === "overview" && <Overview hub={hub} prefs={prefs} theme={theme} streak={streak} list={list} attention={attention} onShare={() => setStudio({})} onGo={setPage} onWrapped={openWrapped} />}
          {page === "history" && <History hub={hub} onWrapped={openWrapped} />}
          {page === "progress" && <Progress hub={hub} prefs={prefs} streak={streak} list={list} onShareMedal={(medal) => setStudio({ medal })} onGo={setPage} />}
          {page === "agents" && <Agents hub={hub} prefs={prefs} />}
          {page === "settings" && <Settings theme={theme} hub={hub} attention={attention} onTour={() => { setTouring("settings"); setPage("welcome"); }} />}
        </div>
      </main>
      {studio && <ShareStudio hub={hub} prefs={prefs} dark={theme === "dark"} medal={studio.medal} onClose={() => setStudio(null)} />}
      {wrapped !== null && <Wrapped year={wrapped} prefs={prefs} attention={attention} onClose={() => setWrapped(null)} />}
      {party && <Celebrate list={list} keys={party.keys} first={party.first} sound={soundNow(prefs)} onShare={(medal) => setStudio({ medal })} onSeeAll={() => setPage("progress")} onClose={endParty} />}
    </div>
  );
}
