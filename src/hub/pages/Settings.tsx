import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ambient, rotating, turning } from "../../motion";
import { isTauri, PRICES_AT } from "../../live";
import { REPO } from "../../links";
import { isLinux, isMac } from "../../platform";
import { Find, Tabs } from "../sections";
import { matches } from "../search";
import { setPref, usePrefs, type Corner, type Sound } from "../../prefs";
import { chime } from "../../sound";
import type { ThemeName } from "../../theme";
import { AGENT_NAMES } from "../../types";
import type { UpdateStatus } from "../../updates";
import type { Hub } from "../useHub";
import { timeAgo } from "../../format";
import { Html, Icon, Row, Section, Seg, Select, Toggle, WebLink } from "../ui";
import { ShortcutRows } from "../shortcuts";
import { orb } from "../viz";

const PREVIEW_ORB = 28;
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: h, label: hourLabel(h) }));
const size = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

interface DataUse {
  folder: string;
  stats: number;
  prices: number;
  backups: number;
}

/** Updates from GitHub Releases: where you stand, the one next step, and whether to look daily. */
function Updates({ on }: { on: boolean }) {
  const [s, setS] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState<"check" | "download" | "install" | null>(null);
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!isTauri) return;
    void invoke<UpdateStatus>("update_status").then(setS, () => {});
    const offs = [listen<number>("moonlet:update-progress", (e) => setProgress(e.payload)), listen<UpdateStatus>("moonlet:update-ready", (e) => setS(e.payload))];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, []);
  const run = async (step: "check" | "download" | "install") => {
    setBusy(step);
    setProgress(0);
    setNote(null);
    try {
      if (step === "install") await invoke("install_update");
      else {
        const next = await invoke<UpdateStatus>(step === "check" ? "check_update" : "download_update");
        setS(next);
        if (step === "check" && !next.available) setNote({ ok: true, text: `Moonlet ${next.current} is the latest.` });
      }
    } catch (e) {
      setNote({ ok: false, text: String(e) });
    }
    setBusy(null);
  };
  const state = !s?.enabled
    ? "Turned on with the first public release"
    : busy === "download"
      ? `Downloading Moonlet ${s.available}, ${Math.round(progress * 100)}%`
      : s.ready
        ? `Moonlet ${s.available} is ready to install`
        : s.available
          ? `Moonlet ${s.available} is available`
          : `Moonlet ${s.current}`;
  const action = !s?.enabled ? null : s.ready ? ["install", "Restart to update"] : s.available ? ["download", "Download"] : ["check", "Check now"];
  return (
    <>
      <Row label="Updates" sub={note?.text ?? state}>
        {action && (
          <button className={`btn ${s?.ready ? "solid" : "ghost"} sm`} disabled={!!busy} onClick={() => void run(action[0] as "check" | "download" | "install")}>
            {busy === "check" ? "Checking" : busy === "install" ? "Restarting" : action[1]}
          </button>
        )}
      </Row>
      <Row label="Check for updates automatically" sub="Once a day, from GitHub. Nothing about you is sent">
        <Toggle label="Check for updates automatically" on={on} onChange={(v) => setPref("checkUpdates", v)} />
      </Row>
    </>
  );
}

function Slider({ value, min, max, unit, onChange }: { value: number; min: number; max: number; unit: string; onChange: (v: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const pct = ((value - min) / (max - min)) * 100;
  const set = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    onChange(Math.round(min + Math.min(1, Math.max(0, (x - r.left) / r.width)) * (max - min)));
  };
  return (
    <div className="slider">
      <div
        className="track"
        ref={track}
        role="slider"
        tabIndex={0}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          set(e.clientX);
        }}
        onPointerMove={(e) => e.buttons && set(e.clientX)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") onChange(Math.max(min, value - 1));
          if (e.key === "ArrowRight") onChange(Math.min(max, value + 1));
        }}
      >
        <i style={{ right: `${100 - pct}%` }} />
        <b style={{ left: `${pct}%` }} />
      </div>
      <span className="sval">
        {value}
        {unit}
      </span>
    </div>
  );
}

/** A small desktop where the orb shows every appearance change live, card included. */
function Preview({ theme, corner, ping }: { theme: ThemeName; corner: Corner; ping: number }) {
  const box = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [dim, setDim] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setDim({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = card.current;
    if (!c || !ping) return;
    c.classList.remove("ping");
    void c.offsetWidth;
    c.classList.add("ping");
  }, [ping]);
  // Built once per theme: a new drawing would restart its spin on every resize.
  const orbHtml = useMemo(() => orb(PREVIEW_ORB, { theme, count: 1 }), [theme]);
  const m = 12, cw = 150, ch = 44, right = corner[1] === "r", bottom = corner[0] === "b";
  const x = right ? dim.w - m - PREVIEW_ORB : m, y = bottom ? dim.h - m - PREVIEW_ORB : m;
  return (
    <div className={`pvw${theme === "light" ? " lt" : ""}`} ref={box}>
      <div className="pvw-wall" />
      <div className="pvw-app">
        {[70, 52, 64, 40, 58].map((w) => <i key={w} style={{ width: `${w}%` }} />)}
      </div>
      <div className="pvw-card" ref={card} style={{ transform: `translate(${right ? x - cw - 8 : x + PREVIEW_ORB + 8}px,${bottom ? y + PREVIEW_ORB - ch : y}px)` }}>
        <b />
        <i />
      </div>
      <Html className="pvw-orb" html={orbHtml} style={{ transform: `translate(${x}px,${y}px)` }} />
    </div>
  );
}

type Tab = "general" | "alerts" | "orb" | "keys" | "data" | "about";

const TABS: readonly (readonly [Tab, string])[] = [
  ["general", "General"],
  ["alerts", "Notifications"],
  ["orb", "The orb"],
  ["keys", "Shortcuts"],
  ["data", "Privacy"],
  ["about", "About"],
];

/** Each tab's heading: icon, title, one line. */
const HEADS: Record<Tab, [string, string, string]> = {
  general: ["i-palette", "General", "How Moonlet looks, and where it sits"],
  alerts: ["i-bell", "Notifications", "Cards, sound, and when it stays quiet"],
  orb: ["i-orbit", "The orb", "How it behaves on your screen"],
  keys: ["i-keys", "Shortcuts", "Every key Moonlet listens to"],
  data: ["i-shield", "Privacy and data", "What Moonlet keeps, and where"],
  about: ["i-sun", "About", "Version and updates"],
};

/** The tab you were on, for the next time Settings opens. */
const TAB_KEY = "moonlet.settingsTab";
const savedTab = (): Tab => {
  const t = sessionStorage.getItem(TAB_KEY);
  return TABS.some(([id]) => id === t) ? (t as Tab) : "general";
};

/** One setting: its tab, the words that find it (its label, its line and what else people call it), and how it's drawn. */
interface Item {
  tab: Tab;
  find: string;
  node: ReactNode;
}

export function Settings({ theme, hub, attention, onTour }: { theme: ThemeName; hub: Hub; attention: boolean; onTour: () => void }) {
  const p = usePrefs();
  const [tab, setTab] = useState<Tab>(savedTab);
  const [query, setQuery] = useState("");
  // About's orb turns while you look at it. With an agent at work the hub's own motion already turns it.
  const aboutOrbRef = useRef<HTMLDivElement>(null);
  const busy = hub.live.sessions.some((s) => s.status === "working" || s.status === "needs-you");
  const looking = tab === "about" && !query.trim() && attention && !busy;
  useLayoutEffect(() => {
    if (!looking || !aboutOrbRef.current) return;
    return ambient(aboutOrbRef.current, [...turning, rotating(".halo", 26_000)]);
  }, [looking]);
  const [ping, setPing] = useState(0);
  const [editQuiet, setEditQuiet] = useState(false);
  const [storage, setStorage] = useState<DataUse | null>(null);
  const [autostart, setAutostart] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const pricesAt = Number(localStorage.getItem(PRICES_AT) ?? 0);
  const aboutOrb = useMemo(() => orb(56, { theme }), [theme]);

  useEffect(() => {
    if (!isTauri) return;
    void invoke<DataUse>("storage").then(setStorage);
    void invoke<boolean>("autostart_enabled").then(setAutostart);
  }, []);
  useEffect(() => {
    if (!confirmReset) return;
    const t = setTimeout(() => setConfirmReset(false), 4000);
    return () => clearTimeout(t);
  }, [confirmReset]);

  const quiet = p.quietFrom > p.quietTo ? [[0, p.quietTo], [p.quietFrom, 24]] : [[p.quietFrom, p.quietTo]];
  const now = new Date(), nowPct = ((now.getHours() + now.getMinutes() / 60) / 24) * 100;
  const stored = storage ? storage.stats + storage.prices + storage.backups : 0;
  const login = isMac || isLinux ? "Open at login" : "Start with Windows";

  const run = async (task: () => Promise<string>) => {
    try {
      setNote({ ok: true, text: await task() });
    } catch (e) {
      setNote({ ok: false, text: String(e) });
    }
  };
  const exportCsv = () => run(async () => `Saved to ${await invoke<string>("export_stats")}`);
  const reset = () => {
    if (!confirmReset) return setConfirmReset(true);
    setConfirmReset(false);
    void run(async () => {
      await invoke("reset_stats");
      setStorage(await invoke<DataUse>("storage"));
      return "Your stats were erased. Moonlet starts counting again from now.";
    });
  };
  const testCard = () => {
    setPing((n) => n + 1);
    if (isTauri) void emit("moonlet:test-card");
  };
  const toggle = (label: string, sub: string | undefined, on: boolean, set: (v: boolean) => void) => (
    <Row label={label} sub={sub}>
      <Toggle label={label} on={on} onChange={set} />
    </Row>
  );

  const items: Item[] = [
    // General
    {
      tab: "general",
      find: "Theme Match system Dark Light mode colors appearance Where the orb sits corner position place top bottom left right",
      node: (
        <div className="ap2">
          <div className="ap-c">
            <div className="grp">
              <div className="grp-l">Theme</div>
              <Seg value={p.theme} onChange={(v) => setPref("theme", v)} options={[["system", "Match system"], ["dark", "Dark"], ["light", "Light"]]} />
            </div>
            <div className="grp">
              <div className="grp-l">Where the orb sits</div>
              <div className="corners" role="radiogroup">
                {(["tl", "tr", "bl", "br"] as Corner[]).map((c) => (
                  <i key={c} className={`${c}${p.corner === c ? " on" : ""}`} role="radio" aria-checked={p.corner === c} aria-label={{ tl: "Top left", tr: "Top right", bl: "Bottom left", br: "Bottom right" }[c]} onClick={() => setPref("corner", c)} />
                ))}
              </div>
            </div>
          </div>
          <Preview theme={theme} corner={p.corner} ping={ping} />
        </div>
      ),
    },
    { tab: "general", find: `${login} startup boot autostart launch sign in`, node: (
      <Row label={login} sub="The orb appears as soon as you sign in">
        <Toggle label={login} on={autostart} onChange={(v) => isTauri && void invoke<boolean>("set_autostart", { on: v }).then(setAutostart)} />
      </Row>
    ) },
    { tab: "general", find: "Always in front on top above every window pin", node: toggle("Always in front", "Stays above every window", p.alwaysOnTop, (v) => setPref("alwaysOnTop", v)) },
    { tab: "general", find: "Snap to screen edges drag magnet", node: toggle("Snap to screen edges", "When you drag the orb near one", p.snap, (v) => setPref("snap", v)) },

    // Notifications
    { tab: "alerts", find: "Show cards notifications popups alerts toast needs you finishes", node: toggle("Show cards", "When an agent needs you or finishes", p.cards, (v) => setPref("cards", v)) },
    { tab: "alerts", find: "Cards stay for seconds duration time how long", node: (
      <Row label="Cards stay for" sub="Unless you hover them">
        <Slider value={p.cardSeconds} min={3} max={15} unit="s" onChange={(v) => setPref("cardSeconds", v)} />
      </Row>
    ) },
    { tab: "alerts", find: "Requests wait until answered permission approval questions fade", node: toggle("Requests wait until answered", "They never fade on their own", p.waitForAnswer, (v) => setPref("waitForAnswer", v)) },
    { tab: "alerts", find: "Card summaries what the agent said text privacy", node: toggle("Card summaries", "What the agent said it did", p.summaries, (v) => setPref("summaries", v)) },
    { tab: "alerts", find: "Moonlet's own cards nudges streak reminder morning brief medals", node: toggle("Moonlet's own cards", "Streak reminders, your morning brief, new medals", p.nudges, (v) => setPref("nudges", v)) },
    { tab: "alerts", find: "Streak moments moondust daily first task celebration", node: toggle("Streak moments", "A burst of moondust with your first finished task each day", p.streakMoments, (v) => setPref("streakMoments", v)) },
    {
      tab: "alerts",
      find: "Sound Glass Chime Orbit off volume mute audio chime noise",
      node: (
        <div className="grp">
          <div className="grp-l">Sound</div>
          <div className="snd">
            {(["glass", "chime", "orbit", "off"] as Sound[]).map((s) => (
              <button
                key={s}
                className={`chip2${p.sound === s ? " on" : ""}`}
                onClick={() => {
                  setPref("sound", s);
                  chime("approval", s);
                }}
              >
                {s !== "off" && <Icon id="i-play" size={9} />}
                {s[0].toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
        </div>
      ),
    },
    {
      tab: "alerts",
      find: "Quiet hours silent night do not disturb sleep schedule",
      node: (
        <div className="grp">
          <div className="grp-l">Quiet hours</div>
          <div className="qh">
            <div className="qh-bar">
              {quiet.map(([a, b]) => <i key={a} style={{ left: `${(a / 24) * 100}%`, width: `${((b - a) / 24) * 100}%` }} />)}
              <b style={{ left: `${nowPct}%` }} />
            </div>
            <div className="qh-k"><span>12am</span><span>6am</span><span>12pm</span><span>6pm</span><span>12am</span></div>
          </div>
          <div className="qh-t">
            {editQuiet ? (
              <span className="qh-edit">
                Silent from
                <Select label="Silent from" value={p.quietFrom} options={HOURS} onChange={(v) => setPref("quietFrom", v)} />
                to
                <Select label="Silent until" value={p.quietTo} options={HOURS} onChange={(v) => setPref("quietTo", v)} />
              </span>
            ) : (
              <span>Silent from <b>{hourLabel(p.quietFrom)}</b> to <b>{hourLabel(p.quietTo)}</b></span>
            )}
            <button className="btn ghost sm" onClick={() => setEditQuiet((e) => !e)}>{editQuiet ? "Done" : "Edit"}</button>
          </div>
        </div>
      ),
    },
    { tab: "alerts", find: "Quiet during full screen games videos presentations focus", node: toggle("Quiet during full screen", "Games, videos, presentations: cards wait on the orb", p.quietFullscreen, (v) => setPref("quietFullscreen", v)) },
    { tab: "alerts", find: "Only Moonlet notifies you silence terminal agents notifications desktop apps windows settings", node: <QuietRow on={p.quietAgents} cards={p.cards} /> },
    { tab: "alerts", find: "Send a test card try preview example", node: (
      <div className="st-f">
        <button className="btn ghost sm" onClick={testCard}>Send a test card</button>
        <span>It lands on your orb and in the preview</span>
      </div>
    ) },

    // The orb
    { tab: "orb", find: "Warn on the orb when a plan runs low usage limits coral arc", node: toggle("Warn when a plan runs low", "Under 20% left, its orbit turns coral", p.usageArcs, (v) => setPref("usageArcs", v)) },
    { tab: "orb", find: "Dim when nothing is happening idle sleep darker", node: toggle("Dim when nothing is happening", "The orb rests when no agent works", p.dimIdle, (v) => setPref("dimIdle", v)) },
    { tab: "orb", find: "Lighter motion on battery power saving laptop animation", node: toggle("Lighter motion on battery", "Orbits step 30 times a second", p.batterySaver, (v) => setPref("batterySaver", v)) },

    // Shortcuts
    { tab: "keys", find: "Shortcuts keyboard keys hotkeys keybindings Go to a chat Open the hub Approve Deny Clear Bring back Close Esc Alt", node: <ShortcutRows /> },
    { tab: "keys", find: "Show me around tour how it works help start", node: (
      <Row label="Show me around" sub="The short tour: the orb, its cards and these keys">
        <button className="btn ghost" onClick={onTour}>Start</button>
      </Row>
    ) },

    // Privacy and data
    { tab: "data", find: "Privacy data local nothing sent account", node: (
      <p className="priv">Everything Moonlet knows stays on this computer. It has no account and sends nothing; it only downloads the public list of model prices and its own updates.</p>
    ) },
    { tab: "data", find: "Claude Code limits in the background plan usage login", node: toggle(
      "Claude Code limits in the background",
      "The Claude app doesn't report your limits, so Moonlet asks Claude Code itself, for free. An older Claude Code gets a tiny request on your plan instead, at most every 15 minutes. Moonlet never sees your login",
      p.claudeLimits,
      (v) => setPref("claudeLimits", v),
    ) },
    { tab: "data", find: "Kept on this computer storage size folder stats prices backups disk", node: (
      <div className="store">
        <div className="store-t"><span>Kept on this computer</span><b>{storage ? size(stored) : ""}</b></div>
        <div className="store-b">
          {storage && stored > 0 && [storage.stats, storage.prices, storage.backups].map((b, i) => <i key={i} style={{ width: `${(b / stored) * 100}%` }} />)}
        </div>
        <div className="store-k"><span><i />Your stats</span><span><i />Model prices</span><span><i />Settings backups</span></div>
        <button className="store-path" onClick={() => isTauri && void invoke("open_data_folder")} title="Open the folder">
          <code>{storage?.folder ?? "%LOCALAPPDATA%\\app.moonlet"}</code>
        </button>
      </div>
    ) },
    { tab: "data", find: "Keep model prices current costs pricing download", node: (
      <>
        {toggle("Keep model prices current", pricesAt ? `Checked ${timeAgo(Date.now() - pricesAt)}` : "Built-in prices until the first check", p.updatePrices, (v) => setPref("updatePrices", v))}
        {hub.unpriced.length > 0 && <p className="priv warn">No price yet for {hub.unpriced.join(", ")}. Its costs show once a price list includes it.</p>}
      </>
    ) },
    { tab: "data", find: "Export CSV Reset stats erase delete history", node: (
      <>
        {note && <p className={`ag-note${note.ok ? "" : " bad"}`}>{note.text}</p>}
        <div className="st-f">
          <button className="btn ghost sm" onClick={() => void exportCsv()} disabled={!isTauri}>Export CSV</button>
          <button className={`btn ghost sm danger${confirmReset ? " armed" : ""}`} onClick={reset} disabled={!isTauri}>{confirmReset ? "Click again to erase" : "Reset stats"}</button>
        </div>
      </>
    ) },

    // About
    { tab: "about", find: "About Moonlet version preview", node: (
      <div className="ab">
        <div className="ab-orb" ref={aboutOrbRef}><span className="halo" /><Html html={aboutOrb} /></div>
        <div>
          <b>Moonlet {__APP_VERSION__}</b>
          <span className="ok-t"><span className="ok" />Early preview, running on this computer</span>
        </div>
      </div>
    ) },
    { tab: "about", find: "Updates check for updates automatically new version download install", node: <Updates on={p.checkUpdates} /> },
    ...(hub.agents
      ? [{ tab: "about" as const, find: "Tested with agent versions", node: (
          <Row label="Tested with" sub="The agent versions this Moonlet was checked against">
            <span className="tested">{hub.agents.map((a) => `${AGENT_NAMES[a.agent]} ${a.testedVersion}`).join(", ")}</span>
          </Row>
        ) }]
      : []),
    { tab: "about", find: "GitHub source code open source", node: (
      <div className="st-f">
        <WebLink className="btn ghost sm" href={REPO}>GitHub</WebLink>
      </div>
    ) },
  ];

  const searching = query.trim() !== "";
  // Each keeps its place in the whole list as its key, so a row with state of its own never swaps with another.
  const all = items.map((item, key) => ({ ...item, key }));
  const shown = searching ? all.filter((i) => matches(query, `${HEADS[i.tab][1]} ${i.find}`)) : all.filter((i) => i.tab === tab);
  const groups = searching ? TABS.map(([id]) => id).filter((id) => shown.some((i) => i.tab === id)) : [tab];
  const pick = (t: Tab) => {
    setQuery("");
    setTab(t);
    sessionStorage.setItem(TAB_KEY, t);
  };

  return (
    <>
      <div className="p-head">
        <div>
          <h1 className="h1">Settings</h1>
          <p className="lead">Every change shows live, here and on the orb on your desktop.</p>
        </div>
      </div>
      <Tabs parts={TABS} at={searching ? null : tab} onChange={pick} label="Settings">
        <Find value={query} onChange={setQuery} placeholder="Search settings" />
      </Tabs>
      <div className="one-col" key={searching ? "found" : tab}>
        {groups.map((g) => {
          const [icon, title, about] = HEADS[g];
          return (
            <Section key={g} id={g} icon={icon} title={title} about={about} className="s6">
              {shown
                .filter((i) => i.tab === g)
                .map((i) => (
                  <Fragment key={i.key}>{i.node}</Fragment>
                ))}
            </Section>
          );
        })}
        {searching && !shown.length && (
          <p className="found-none">
            Nothing matches <b>{query.trim()}</b>. Try another word, like sound, corner or battery.
          </p>
        )}
      </div>
    </>
  );
}

/** "Only Moonlet notifies you", what it's silencing right now, and the way to the apps' own switches. */
function QuietRow({ on, cards }: { on: boolean; cards: boolean }) {
  const [silenced, setSilenced] = useState<string[] | null>(null);
  useEffect(() => {
    if (!isTauri) return setSilenced(on && cards ? ["Claude Code", "Codex"] : []);
    void invoke<string[]>("set_quiet_agents", { on: on && cards }).then(setSilenced, () => setSilenced([]));
  }, [on, cards]);
  const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const sub = !on
    ? "Your agents stop their own terminal notifications while Moonlet can reach you"
    : !cards
      ? "Paused while cards are off, so your agents can still reach you"
      : silenced === null
        ? "Checking your agents"
        : silenced.length
          ? `Silencing ${list(silenced)} in the terminal, until you quit Moonlet or hide the orb`
          : "Nothing to silence yet. Connect Claude Code or Codex first";
  return (
    <>
      <Row label="Only Moonlet notifies you" sub={sub}>
        <Toggle label="Only Moonlet notifies you" on={on} onChange={(v) => setPref("quietAgents", v)} />
      </Row>
      {on && (
        <Row label="The desktop apps" sub={`The Claude, Codex and Grok Build apps keep their own switch in ${isMac ? "System Settings" : isLinux ? "your system's settings" : "Windows settings"}`}>
          <button className="btn ghost sm" onClick={() => isTauri && void invoke("open_notification_settings")}>
            Open
          </button>
        </Row>
      )}
    </>
  );
}
