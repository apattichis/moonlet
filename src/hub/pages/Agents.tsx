import { Tabs } from "../sections";
import "./agents.css";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNow } from "../../hooks";
import { isTauri } from "../../live";
import { isMac } from "../../platform";
import { PLANS, setAgentPref, type Prefs } from "../../prefs";
import { AGENT_NAMES, AGENT_ORDER, CAN_APPROVE, showsLimits, type AgentId } from "../../types";
import { DEMO_LEAN } from "../data";
import { KINDS, LARGE_FILE_TOKENS, leanLine, leanResult, mixLine, weekMix, type LeanStatus } from "../lean";
import { LiveList } from "../LiveList";
import { dateKey, hoursToday } from "../model";
import { type AgentStatus, type Hub } from "../useHub";
import { duration, money, ResetsIn, resetsIn, timeAgo, tokens } from "../../format";
import { Html, Icon, Select, Toggle } from "../ui";
import { agentOrbit, dayStrip, LOGO, ring } from "../viz";


/** What each hook tells Moonlet, in words; the hook's own name shows on hover. */
const HOOK_WORDS: Record<string, string> = {
  SessionStart: "A session starts",
  sessionStart: "A session starts",
  UserPromptSubmit: "You send a prompt",
  beforeSubmitPrompt: "You send a prompt",
  PostToolUse: "It uses a tool",
  postToolUse: "It uses a tool",
  PermissionRequest: "It asks for permission",
  afterAgentResponse: "It replies",
  Stop: "It finishes a turn",
  stop: "It finishes a turn",
  Interrupt: "You stop a turn",
  SessionEnd: "A session ends",
  sessionEnd: "A session ends",
  StatusLine: "Plan limits and exact cost",
};

/** What connecting gets you, per agent: shown before you connect. */
const GETS: Record<AgentId, [string, string, string][]> = {
  claude: [
    ["i-orbit", "Live on the orb", "Each session circles the orb while it works, and stops at the top when it needs you."],
    ["i-check", "Approve from the card", "Answer a permission request without switching windows, if you turn it on."],
    ["i-bolt", "Plan limits and cost", "What's left of your 5-hour window and week, and what each session cost."],
  ],
  codex: [
    ["i-orbit", "Live on the orb", "Each session circles the orb while it works, and stops at the top when it needs you."],
    ["i-check", "Approve from the card", "Answer a permission request without switching windows, if you turn it on."],
    ["i-bolt", "Plan limits", "What's left of your 5-hour window and week, read from Codex's own log."],
  ],
  cursor: [
    ["i-orbit", "Live on the orb", "Each chat circles the orb while it works, with what it's doing."],
    ["i-bell", "Told when it's done", "A card when a chat finishes, with what it did. Click it to jump back."],
    ["i-bolt", "What's left this week", "What's left of the week you share with Grok and Grok Bot, and real tokens from every turn."],
  ],
};

const PICKED = "moonlet.agents.picked";
/** When you connected an agent here, so the page can walk you through its first event. */
const connectedKey = (a: AgentId) => `moonlet.agents.connectedAt.${a}`;
const SETUP_FOR_MS = 24 * 3_600_000;
/** How long "you're all set" stays after the first event arrives. */
const CELEBRATE_MS = 3 * 60_000;

/** "prolite" from Codex reads as "Pro Lite". */
const planName = (raw: string) => raw.replace(/lite$/, " lite").replace(/\b\w/g, (c) => c.toUpperCase());

/** Above zero when version `a` is newer than `b`. */
function compareVersions(a: string, b: string) {
  // "1.2.3-beta" compares as 1.2.3.
  const x = a.split(".").map((p) => parseInt(p, 10) || 0), y = b.split(".").map((p) => parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  }
  return 0;
}

/** Installed version against the one this Moonlet was tested with. */
function versionNote(s: AgentStatus) {
  const name = AGENT_NAMES[s.agent];
  if (!s.installedVersion) return `${name} wasn't found on your PATH. Moonlet was tested with ${s.testedVersion}.`;
  const diff = compareVersions(s.installedVersion, s.testedVersion);
  if (diff === 0) return `${name} ${s.installedVersion}, the version Moonlet was tested with.`;
  return diff > 0
    ? `${name} ${s.installedVersion} is newer than the ${s.testedVersion} Moonlet was tested with. It should keep working; Test connection checks it.`
    : `${name} ${s.installedVersion}. Moonlet was tested with ${s.testedVersion}; updating ${name} is recommended.`;
}

/** Where an agent's sessions circle, among the agents on the orb. */
function trackName(a: AgentId, onOrb: AgentId[]) {
  const i = onOrb.indexOf(a);
  if (i < 0 || onOrb.length === 1) return "Its sessions circle the orb";
  const names = onOrb.length === 2 ? ["inner", "outer"] : ["inner", "middle", "outer"];
  return `Its sessions circle the ${names[i]} orbit`;
}

type Tone = "on" | "warn" | "off";

/** An agent's state in a few words: the long form for its page, the short one for the list. */
function stateOf(s: AgentStatus, last: number | undefined, now: number): { tone: Tone; long: string; short: string } {
  if (!s.connected && !s.partial) return { tone: "off", long: "Not connected", short: "Not connected" };
  if (s.partial) return { tone: "warn", long: "Partly connected. Connect again to finish.", short: "Needs a reconnect" };
  if (!s.current) return { tone: "warn", long: "Connected to another copy of Moonlet. Connect again to use this one.", short: "Needs a reconnect" };
  if (last) return { tone: "on", long: `Listening, last heard ${timeAgo(now - last)}`, short: `Heard ${timeAgo(now - last)}` };
  return { tone: "on", long: "Connected, waiting for its first event", short: "Waiting for its first event" };
}

const dot = (tone: Tone) => (tone === "on" ? "ok" : tone === "warn" ? "ok warn" : "ok off");

/** An agent's page, one part at a time: what it did today, what it uses, its switches, and its connection. */
type View = "today" | "usage" | "settings" | "link";
const VIEWS: readonly (readonly [View, string])[] = [
  ["today", "Today"],
  ["usage", "Usage"],
  ["settings", "Settings"],
  ["link", "Connection"],
];
/** The part you were on, kept as you move between agents and for the next time the page opens. */
const VIEW_KEY = "moonlet.agents.view";
const savedView = (): View => {
  const v = sessionStorage.getItem(VIEW_KEY);
  return VIEWS.some(([id]) => id === v) ? (v as View) : "today";
};

export function Agents({ hub, prefs }: { hub: Hub; prefs: Prefs }) {
  const now = useNow(5_000);
  const [picked, setPicked] = useState<AgentId>(() => {
    const saved = localStorage.getItem(PICKED) as AgentId | null;
    return saved && AGENT_ORDER.includes(saved) ? saved : "claude";
  });
  const pick = (a: AgentId) => {
    setPicked(a);
    localStorage.setItem(PICKED, a);
  };
  const [view, setView] = useState<View>(savedView);
  const show = (v: View) => {
    setView(v);
    sessionStorage.setItem(VIEW_KEY, v);
  };
  const onOrb = AGENT_ORDER.filter((a) => prefs.showOnOrb[a] !== false && hub.agents?.some((x) => x.agent === a && (x.connected || x.partial)));
  const current = hub.agents?.find((x) => x.agent === picked);
  // Lean answers for each agent: read from their instruction files once, then kept as each switch changes.
  const [lean, setLean] = useState<LeanStatus[]>(isTauri ? [] : DEMO_LEAN);
  useEffect(() => {
    if (isTauri) void invoke<LeanStatus[]>("lean_status").then(setLean, () => {});
  }, []);
  const linked = !!current && (current.connected || current.partial);
  const putLean = (l: LeanStatus) => setLean((all) => all.map((x) => (x.agent === l.agent ? l : x)));

  return (
    <>
      <div className="p-head">
        <div>
          <h1 className="h1">Agents</h1>
          <p className="lead">Moonlet listens through each agent's own hooks. Connecting adds a few lines to its settings; disconnecting removes exactly those.</p>
        </div>
      </div>
      <div className="agx jumpy">
        <aside className="agx-rail">
          <div className="agx-tabs" role="tablist" aria-label="Agents">
            {AGENT_ORDER.map((a) => {
              const s = hub.agents?.find((x) => x.agent === a);
              return s ? <AgentTab key={a} s={s} hub={hub} now={now} on={a === picked} onPick={() => pick(a)} /> : <div key={a} className="agx-tab wait" aria-busy="true" />;
            })}
          </div>
          <p className="agx-trust">
            <Icon id="i-shield" size={14} />
            <span>Moonlet only watches. It never reads your login or sends your data anywhere, and it can't approve anything unless you turn that on for an agent.</span>
          </p>
        </aside>
        <div className="agx-main" key={picked}>
          {linked && <Tabs parts={VIEWS} at={view} onChange={show} label={AGENT_NAMES[picked]} />}
          {current ? (
            <AgentPage s={current} view={linked ? view : "today"} hub={hub} prefs={prefs} now={now} onOrb={onOrb} lean={lean.find((l) => l.agent === picked)} onLean={putLean} />
          ) : (
            <div className="tile agx-hero wait" aria-busy="true" />
          )}
        </div>
      </div>
    </>
  );
}

/** One agent in the list: its mark, its name, how it's doing, and what's running. */
function AgentTab({ s, hub, now, on, onPick }: { s: AgentStatus; hub: Hub; now: number; on: boolean; onPick: () => void }) {
  const a = s.agent;
  const st = stateOf(s, hub.live.lastEvent[a], now);
  const mine = hub.live.sessions.filter((x) => x.agent === a);
  const working = mine.filter((x) => x.status === "working").length;
  const asking = mine.filter((x) => x.status === "needs-you").length;
  return (
    <button role="tab" aria-selected={on} className={`agx-tab${on ? " on" : ""}`} style={{ "--agent": `var(--${a})` } as CSSProperties} onClick={onPick}>
      <img className="agx-tab-l" src={LOGO[a]} alt="" />
      <span className="agx-tab-t">
        <span className="agx-tab-n">{AGENT_NAMES[a]}</span>
        <span className="agx-tab-s">
          <span className={dot(st.tone)} />
          <span className="agx-tab-st">{st.short}</span>
        </span>
      </span>
      {asking > 0 ? (
        <span className="agx-live amber" title={`${asking} waiting for you`}>{asking}</span>
      ) : working > 0 ? (
        <span className="agx-live" title={`${working} working`}>{working}</span>
      ) : null}
    </button>
  );
}


function AgentPage({ s, view, hub, prefs, now, onOrb, lean, onLean }: {
  s: AgentStatus;
  view: View;
  hub: Hub;
  prefs: Prefs;
  now: number;
  onOrb: AgentId[];
  lean?: LeanStatus;
  onLean: (l: LeanStatus) => void;
}) {
  const a = s.agent;
  const name = AGENT_NAMES[a];
  const { live, days } = hub;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [armed, setArmed] = useState(false);
  const [connectedAt, setConnectedAt] = useState(() => Number(localStorage.getItem(connectedKey(a))) || 0);
  const [justLinked, setJustLinked] = useState(false);
  const mine = live.sessions.filter((x) => x.agent === a);
  const working = mine.filter((x) => x.status === "working").length;
  const asking = mine.some((x) => x.status === "needs-you");
  // Redrawn only when it changes, so the orbit's spin isn't restarted by every refresh.
  const orbit = useMemo(() => agentOrbit(working, asking, 76), [working, asking]);
  const today = days.ago(0).s;
  const last = live.lastEvent[a];
  const st = stateOf(s, last, now);
  const off = st.tone === "off";

  // Disarm a pending disconnect after a few seconds, like every other two-step button in the hub.
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4_000);
    return () => clearTimeout(t);
  }, [armed]);

  const connect = async (on: boolean) => {
    setBusy(true);
    setNote(null);
    try {
      hub.setAgent(await invoke<Omit<AgentStatus, "installedVersion">>("connect_agent", { agent: a, on }));
      if (on) {
        const t = Date.now();
        localStorage.setItem(connectedKey(a), String(t));
        setConnectedAt(t);
        setJustLinked(true);
      } else {
        localStorage.removeItem(connectedKey(a));
        setConnectedAt(0);
        setNote({ ok: true, text: `Disconnected. Moonlet's hooks were removed from ${name}'s settings and nothing else was changed.` });
      }
    } catch (e) {
      setNote({ ok: false, text: String(e) });
    }
    setArmed(false);
    setBusy(false);
  };

  // A walk through the first event, for a day after connecting here, until it's heard and celebrated.
  const heardSince = connectedAt > 0 && last != null && last >= connectedAt;
  const showSetup = !off && connectedAt > 0 && now - connectedAt < SETUP_FOR_MS && (!heardSince || now - last! < CELEBRATE_MS);

  const hero = (
      <section id="sec-today" className={`tile agx-hero${justLinked ? " linked" : ""}`} style={{ "--agent": `var(--${a})` } as CSSProperties}>
        <div className="agx-head">
          <span className="agx-logo">
            <img src={LOGO[a]} alt="" />
            {!off && (
              <span className={`agx-badge ${st.tone}`} aria-hidden="true">
                <svg width="10" height="10" viewBox="0 0 10 10">
                  {st.tone === "on" ? <path d="M2.4 5.2 4.3 7l3.3-3.6" /> : <path d="M5 2.6v3M5 7.4v.1" />}
                </svg>
              </span>
            )}
          </span>
          <div className="agx-id">
            <h2 className="agx-n">{name}</h2>
            <div className="agx-s">
              <span className={dot(st.tone)} />
              {st.long}
            </div>
          </div>
          <Html html={orbit} className="agx-orbit" />
        </div>

        {off ? (
          <div className="agx-pitch">
            <p className="agx-pitch-p">
              Connect {name} and Moonlet adds its hooks to <code>{s.configPath}</code>. Nothing else in that file changes, and Disconnect removes exactly those lines.
            </p>
            <div className="agx-gets">
              {GETS[a].map(([icon, title, text]) => (
                <div key={title} className="agx-get">
                  <span className="ic">
                    <Icon id={icon} size={14} />
                  </span>
                  <div>
                    <div className="agx-get-t">{title}</div>
                    <div className="agx-get-s">{text}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="agx-cta">
              <button className="btn solid lg" disabled={busy || !isTauri} onClick={() => void connect(true)}>
                Connect {name}
              </button>
              {note && <span className={`agx-note${note.ok ? "" : " bad"}`}>{note.text}</span>}
            </div>
          </div>
        ) : (
          <>
            {st.tone === "warn" && (
              <div className="agx-warn">
                <span>{s.partial ? `Some of Moonlet's hooks are missing from ${name}'s settings.` : `${name}'s hooks point at another copy of Moonlet.`}</span>
                <button className="btn solid sm" disabled={busy || !isTauri} onClick={() => void connect(true)}>
                  Connect again
                </button>
              </div>
            )}
            {st.tone === "on" && s.needsRestart && (
              <div className="agx-warn">
                <span>
                  {isMac
                    ? `${name} was already open when its hooks changed, so it hasn't loaded Moonlet's. Quit the Codex app with ⌘Q (closing its window keeps it running), and codex in any terminal, then open it again.`
                    : `${name} was already open when its hooks changed, so it hasn't loaded Moonlet's. Quit ${name} (the ChatGPT app, and codex in any terminal) and open it again.`}
                </span>
              </div>
            )}
            <div className="agx-figs">
              <div>
                <div className="num">{today?.sessions[a] ?? 0}</div>
                <div className="t-sub">sessions today</div>
              </div>
              <div>
                <div className="num">{duration(today?.agentMs[a] ?? 0)}</div>
                <div className="t-sub">agent time</div>
              </div>
              <div>
                <div className="num">{tokens(today?.output[a] ?? 0)}</div>
                <div className="t-sub">tokens written</div>
              </div>
            </div>
            <div className="agx-day">
              <Html html={dayStrip(hoursToday(days, a))} />
            </div>
            <div className="agx-sec">
              <div className="agx-h">Right now</div>
              <LiveList sessions={mine} now={now} logos={false} detail max={4} empty={`Nothing running. Your next ${name} prompt shows up here and on the orb.`} />
            </div>
          </>
        )}
      </section>
  );

  if (off) return hero;
  return (
    <div className="agx-view" key={view}>
      {view === "today" && (
        <>
          {hero}
          {showSetup && <Setup s={s} last={last} now={now} heard={heardSince} onDismiss={() => (localStorage.removeItem(connectedKey(a)), setConnectedAt(0))} />}
        </>
      )}
      {view === "usage" && (
        <>
          <PlanTile s={s} hub={hub} prefs={prefs} now={now} />
          <TokensTile s={s} hub={hub} now={now} lean={lean} />
        </>
      )}
      {view === "settings" && <AgentSettings s={s} prefs={prefs} onOrb={onOrb} lean={lean} onLean={onLean} hub={hub} now={now} />}
      {view === "link" && <Health s={s} hub={hub} busy={busy} setBusy={setBusy} armed={armed} setArmed={setArmed} onDisconnect={() => void connect(false)} note={note} setNote={setNote} />}
    </div>
  );
}

/** Every switch for one agent, together: where it shows, what it tells you, and how it answers. */
function AgentSettings({ s, prefs, onOrb, lean, onLean, hub, now }: { s: AgentStatus; prefs: Prefs; onOrb: AgentId[]; lean?: LeanStatus; onLean: (l: LeanStatus) => void; hub: Hub; now: number }) {
  const a = s.agent;
  const row = (label: string, sub: string, on: boolean, set: (on: boolean) => void) => (
    <div className="row">
      <span className="rl">
        {label}
        <span>{sub}</span>
      </span>
      <Toggle label={label} on={on} onChange={set} />
    </div>
  );
  return (
    <section className="tile agx-tile" id="sec-settings">
      <div className="agx-h">On your screen</div>
      {row("Show on the orb", trackName(a, onOrb), prefs.showOnOrb[a] ?? true, (on) => setAgentPref("showOnOrb", a, on))}
      {row("Tell me when it finishes", "A card with what it did", prefs.notifyDone[a] ?? true, (on) => setAgentPref("notifyDone", a, on))}
      {CAN_APPROVE.includes(a) ? (
        row("Approve from Moonlet", "Answer its requests right from the card", prefs.approve[a] ?? false, (on) => setAgentPref("approve", a, on))
      ) : (
        <div className="row">
          <span className="rl">
            Approvals<span>Answered in Grok Build itself: its app can't tell Moonlet it's waiting</span>
          </span>
        </div>
      )}
      <div className="agx-h agx-h2">Answers</div>
      <LeanRows s={s} hub={hub} now={now} lean={lean} onLean={onLean} />
    </section>
  );
}

/** The first event, step by step, right after connecting: it ticks off live as the agent reports in. */
function Setup({ s, last, now, heard, onDismiss }: { s: AgentStatus; last: number | undefined; now: number; heard: boolean; onDismiss: () => void }) {
  const name = AGENT_NAMES[s.agent];
  const steps: [done: boolean, title: string, text: string][] = [[true, "Hooks added", `In ${s.configPath}`]];
  if (s.agent === "codex") steps.push([heard, "Trust them in Codex", "Codex runs new hooks only after you trust them once: in a terminal, run codex, type /hooks and trust Moonlet's."]);
  steps.push(
    heard
      ? [true, `Heard from ${name}`, `${last ? timeAgo(now - last) : "Just now"}. You're all set: its sessions show up here and on the orb.`]
      : [false, `Send a prompt in ${name}`, s.agent === "cursor" ? "It shows up the moment it arrives. Grok Build picks up new hooks by itself; if nothing shows, restart Grok Build." : "It shows up here and on the orb the moment it arrives. A session that was already open needs a new prompt."],
  );
  const waitingAt = steps.findIndex(([done]) => !done);
  return (
    <section className={`tile agx-setup${heard ? " done" : ""}`}>
      <div className="agx-setup-h">
        <div>
          <div className="agx-setup-t">{heard ? `${name} is connected` : `Finish connecting ${name}`}</div>
          <div className="agx-setup-s">{heard ? "Everything is wired up." : "This ticks itself off as soon as it hears from it."}</div>
        </div>
        <button className="x" aria-label="Hide" onClick={onDismiss}>
          <Icon id="i-x" size={14} />
        </button>
      </div>
      <ol className="agx-steps">
        {steps.map(([done, title, text], i) => (
          <li key={title} className={done ? "done" : i === waitingAt ? "now" : ""}>
            <span className="agx-step-m" aria-hidden="true">
              {done ? (
                <svg width="12" height="12" viewBox="0 0 12 12">
                  <path d="M2.8 6.2 5 8.3l4.2-4.6" />
                </svg>
              ) : (
                <i />
              )}
            </span>
            <div>
              <div className="agx-step-t">{title}</div>
              <div className="agx-step-s">{text}</div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Plan limits (or Grok Build's last 7 days, until Grok Bot reads its week) and the plan you pay for, which sets the plan value on Progress. */
function PlanTile({ s, hub, prefs, now }: { s: AgentStatus; hub: Hub; prefs: Prefs; now: number }) {
  const a = s.agent;
  const name = AGENT_NAMES[a];
  const five = hub.live.limits[a]?.fiveHour, wk = hub.live.limits[a]?.weekly, detected = hub.live.limits[a]?.plan, asOf = hub.live.limits[a]?.asOf;
  const recent = hub.live.recent?.[a];
  const options = [{ value: "", label: "Not set" }, ...PLANS[a].map(([id, plan, price, note]) => ({ value: id, label: plan, note: note ?? (price ? `$${price} a month` : "Billed by use") }))];
  // The plan the agent reports (Codex: "plus", "prolite", "pro"), in the list's own words, and picked for you
  // until you choose one yourself.
  const reported = PLANS[a].find(([id]) => id === detected);
  const unset = !prefs.plans[a];
  useEffect(() => {
    if (unset && reported) setAgentPref("plans", a, reported[0]);
  }, [unset, reported, a]);
  return (
    <section className="tile agx-tile" id="sec-plan">
      <div className="agx-h">Plan</div>
      {showsLimits(a, hub.live.limits[a]) ? (
        <div className="lim-r">
          <Html html={ring(LOGO[a], five ? five.leftPct / 100 : null, wk ? wk.leftPct / 100 : null)} />
          <div className="lim-t">
            <div className="lim-v">
              <span>{five ? "Left in this 5-hour window" : wk ? "Left this week" : "Limits not reported yet"}</span>
              {(five || wk) && <span className="num">{Math.round((five ?? wk)!.leftPct)}%</span>}
            </div>
            {five || wk ? (
              <>
                {five && <div className="lim-s">{ResetsIn(five, now)}</div>}
                {wk && <div className="lim-s">Week: {Math.round(wk.leftPct)}% left, {resetsIn(wk, now)}</div>}
                {a === "cursor" && wk && <div className="lim-s">Shared with Grok and Grok Bot{asOf && now - asOf > 30 * 60_000 ? `, read ${timeAgo(now - asOf)}` : ""}.</div>}
              </>
            ) : (
              <div className="lim-s">{a === "claude" ? (s.statusLine ? "Claude Code reports them after a reply in the terminal, on Pro, Max and Ultra. The Claude app doesn't report them." :"Comes through Claude Code's status line; connect again to turn it on") : "Reported after the next reply"}</div>
            )}
          </div>
        </div>
      ) : (
        <div className="lim-r">
          <Html html={ring(LOGO[a], null, null)} />
          <div className="lim-t">
            <div className="lim-v">
              <span>Last 7 days</span>
              {recent && recent.tokens > 0 && <span className="num">{recent.cost >= 1 ? money(recent.cost) : tokens(recent.tokens)}</span>}
            </div>
            <div className="lim-s">{recent && recent.tokens > 0 ? `${tokens(recent.tokens)} tokens${recent.cost >= 1 ? ` at API prices${recent.partial ? `, ${name}'s own models aside` : ""}` : ""}` : "Counted from your next prompt"}</div>
            <div className="lim-s">{a === "cursor" ? "Sign in to Grok's terminal (grok login) and what's left of your week shows here." : `What's left of your plan shows only in ${name}.`}</div>
          </div>
        </div>
      )}
      <div className="row agx-plan">
        <span className="rl">
          Your plan<span>{reported ? `${name} reports ${reported[1]}, $${reported[2]} a month` : detected ? `${name} reports ${planName(detected)}` : "Sets the plan value on Progress"}</span>
        </span>
        <Select label={`${name} plan`} value={prefs.plans[a] ?? ""} options={options} onChange={(v) => setAgentPref("plans", a, v)} />
      </div>
    </section>
  );
}

/** Each agent's instruction file, by name. Cursor keeps your rules in its settings instead. */
const RULES_FILE: Partial<Record<AgentId, string>> = { claude: "CLAUDE.md", codex: "AGENTS.md" };

/** Where an agent's tokens went this week: usually reading, not writing. */
function TokensTile({ s, hub, now, lean }: { s: AgentStatus; hub: Hub; now: number; lean?: LeanStatus }) {
  const a = s.agent;
  const name = AGENT_NAMES[a];
  const file = RULES_FILE[a];
  const today = dateKey(new Date(now));
  // Cursor's own models have no API price, so its split is by token count.
  const partial = hub.live.recent?.[a]?.partial ?? false;
  const mix = useMemo(() => weekMix(hub.days, a, today, !partial), [hub.days, a, today, partial]);
  const big = (lean?.fileTokens ?? 0) > LARGE_FILE_TOKENS;
  return (
    <section id="sec-tokens" className="tile agx-tile tk" style={{ "--agent": `var(--${a})` } as CSSProperties}>
      <div className="agx-h">
        Where your tokens go<span className="agx-hr">Last 7 days</span>
      </div>
      {mix.total > 0 ? (
        <>
          <div className="tk-bar" role="img" aria-label={KINDS.map((k, i) => `${k.label} ${Math.round(mix.share[i] * 100)}%`).join(", ")}>
            {KINDS.map((k, i) =>
              mix.share[i] > 0 ? (
                <span
                  key={k.label}
                  className={`tk-seg k${i}`}
                  style={{ flexGrow: mix.share[i] }}
                  data-tip={`${k.label}: ${tokens(mix.tokens[i])} tokens${mix.byValue ? `, ${money(mix.value[i])} at API prices` : ""}. ${k.sub[0].toUpperCase()}${k.sub.slice(1)}.`}
                />
              ) : null,
            )}
          </div>
          <div className="tk-keys">
            {KINDS.map((k, i) => (
              <div key={k.label} className="tk-key">
                <div className="tk-kl">
                  <span className={`tk-sw k${i}`} />
                  {k.label}
                </div>
                <div className="tk-kv">
                  <span className="num">{Math.round(mix.share[i] * 100)}%</span>
                  <span>{tokens(mix.tokens[i])}</span>
                </div>
              </div>
            ))}
          </div>
          <p className="tk-line">
            {mixLine(a, mix, big ? file : undefined)}
            {mix.byValue ? " Shares are by value at API prices, so cheap cached reads count for less than their size." : ""}
          </p>
        </>
      ) : (
        <p className="tk-line">Counted from your next prompt: what {name} reads, reads again from cache, and writes.</p>
      )}
    </section>
  );
}

/** What the agent's instruction file costs every session, and Lean answers with what it measurably changed. */
function LeanRows({ s, hub, now, lean, onLean }: { s: AgentStatus; hub: Hub; now: number; lean?: LeanStatus; onLean: (l: LeanStatus) => void }) {
  const a = s.agent;
  const name = AGENT_NAMES[a];
  const file = RULES_FILE[a];
  const today = dateKey(new Date(now));
  const since = lean?.on ? lean.since : null;
  const result = useMemo(() => (since ? leanResult(hub.days, a, since) : null), [hub.days, a, since]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const big = (lean?.fileTokens ?? 0) > LARGE_FILE_TOKENS;

  const toggle = async (on: boolean) => {
    if (!lean || busy) return;
    setErr("");
    // The browser preview only pretends: it never touches a file.
    if (!isTauri) return onLean({ ...lean, on, since: on ? today : null });
    setBusy(true);
    try {
      onLean(await invoke<LeanStatus>("set_lean", { agent: a, on }));
    } catch (e) {
      setErr(String(e));
    }
    setBusy(false);
  };
  const copy = () =>
    lean &&
    navigator.clipboard.writeText(lean.rule).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    }, () => setErr("Couldn't copy. Select the rule below and copy it instead."));

  return (
    <div className="tk">
      {file && lean?.supported && (
        <div className={`row tk-file${big ? " big" : ""}`}>
          <span className="rl">
            Your {file}
            <span>
              {lean.fileTokens
                ? `About ${tokens(lean.fileTokens)} tokens, read before your first prompt in every session${big ? ". Trimming what isn't needed every time saves on each one" : ""}`
                : `Empty or missing, so sessions start with nothing extra`}
            </span>
          </span>
          {big && <span className="tk-flag">Large</span>}
        </div>
      )}
      <div className="row">
        <span className="rl">
          Lean answers
          <span>
            {lean?.supported
              ? `Adds one instruction to ${file}: answer concisely, keep code, commands and errors exact. Turning it off removes exactly that.`
              : `${name} keeps your rules in its settings. Copy this one into your User Rules there.`}
          </span>
        </span>
        {lean?.supported ? (
          <Toggle label="Lean answers" on={lean.on} onChange={(on) => void toggle(on)} />
        ) : (
          <button className="btn sm" disabled={!lean} onClick={() => void copy()}>
            {copied ? "Copied" : "Copy rule"}
          </button>
        )}
      </div>
      {since && result && <p className={`tk-line tk-res${result.enough && result.change < -0.02 ? " good" : ""}`}>{leanLine(result, since)}</p>}
      {lean && (
        <details className="tk-rule">
          <summary>The instruction</summary>
          <p>{lean.rule}</p>
        </details>
      )}
      {err && <p className="tk-line bad">{err}</p>}
    </div>
  );
}

/** Which events Moonlet has heard, in words, where its hooks live, and the two actions on them. */
function Health({ s, hub, busy, setBusy, armed, setArmed, onDisconnect, note, setNote }: {
  s: AgentStatus;
  hub: Hub;
  busy: boolean;
  setBusy: (b: boolean) => void;
  armed: boolean;
  setArmed: (b: boolean) => void;
  onDisconnect: () => void;
  note: { ok: boolean; text: string } | null;
  setNote: (n: { ok: boolean; text: string } | null) => void;
}) {
  const a = s.agent;
  const name = AGENT_NAMES[a];
  const seen = new Set(hub.live.hooksSeen[a] ?? []);
  const events = [...s.hooks, ...(a === "claude" && s.statusLine ? ["StatusLine"] : [])];
  const heard = events.filter((h) => seen.has(h)).length;
  const test = async () => {
    setBusy(true);
    try {
      await invoke("test_agent", { agent: a });
      setNote({ ok: true, text: `The hook reached Moonlet the way ${name} runs it. Everything is wired up.` });
    } catch (e) {
      setNote({ ok: false, text: String(e) });
    }
    setBusy(false);
  };
  return (
    <section className="tile agx-tile" id="sec-link">
      <div className="agx-h">
        Connection
        <span className="agx-hr">
          <span className={heard === events.length ? "ok" : "ok idle"} />
          {heard === events.length ? "Heard every event" : `Heard ${heard} of ${events.length} since Moonlet started`}
        </span>
      </div>
      <ul className="agx-events" style={{ gridTemplateRows: `repeat(${Math.ceil(events.length / 2)}, auto)` }}>
        {events.map((h) => (
          <li key={h} className={seen.has(h) ? "on" : ""} title={`${h}: ${seen.has(h) ? "heard" : "not heard yet"}`}>
            <span className="agx-ev-m" aria-hidden="true">
              {seen.has(h) && (
                <svg width="10" height="10" viewBox="0 0 10 10">
                  <path d="M2.3 5.2 4.2 7l3.4-3.7" />
                </svg>
              )}
            </span>
            {HOOK_WORDS[h] ?? h}
          </li>
        ))}
      </ul>
      <p className="agx-fine">
        {heard === events.length
          ? `Every event ${name} sends has reached Moonlet.`
          : `Each one lights up the first time ${name} sends it. Some come rarely, like a permission request, so a few unlit ones are normal.`}
        {a === "codex" && heard === 0 && " Not heard from Codex yet: Codex runs new hooks only after you trust them. In a terminal, run codex, type /hooks and trust Moonlet's."}
        {a === "cursor" && heard === 0 && " Not heard from Grok Build yet: it picks up new hooks by itself; if your next prompt doesn't show, restart Grok Build."}
      </p>
      <div className="agx-meta">
        <span>
          In <code>{s.configPath}</code>
        </span>
        <span>{versionNote(s)}</span>
      </div>
      {note && <p className={`agx-note${note.ok ? "" : " bad"}`}>{note.text}</p>}
      <div className="a-b">
        <button className="btn ghost" disabled={busy || !isTauri} onClick={() => void test()}>
          Test connection
        </button>
        {(s.connected || s.partial) && (
          <button className={`btn ghost danger${armed ? " armed" : ""}`} disabled={busy || !isTauri} onClick={() => (armed ? onDisconnect() : setArmed(true))}>
            {armed ? `Disconnect ${name}?` : "Disconnect"}
          </button>
        )}
      </div>
    </section>
  );
}
