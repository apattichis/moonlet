import { invoke } from "@tauri-apps/api/core";
import { useMemo, useState } from "react";
import { isTauri } from "../live";
import { AGENT_NAMES, AGENT_ORDER, type AgentId } from "../types";
import { CODEX_TRUST, type AgentStatus, type Hub } from "./useHub";
import { Html, Icon } from "./ui";
import { LOGO, orb } from "./viz";

/** A path that wraps at its separators rather than mid-name. */
const breakable = (text: string) => text.split(/(?<=[/\\])/).flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]));

/**
 * First run: connect the agents Moonlet found, showing exactly what connecting adds. Fits the hub's window
 * without scrolling: one card of agent rows, each row's hooks behind its own toggle.
 */
export function FirstRun({ hub, onDone }: { hub: Hub; onDone: () => void }) {
  const [busy, setBusy] = useState<AgentId | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<AgentId | null>(null);
  const anyConnected = hub.agents?.some((a) => a.connected) ?? false;
  // Its moons turn while the welcome is in front (HubApp's ambient motion), like the orb you're about to get.
  const welcomeOrb = useMemo(() => orb(96), []);

  const connect = async (a: AgentId) => {
    setBusy(a);
    setError("");
    try {
      hub.setAgent(await invoke<Omit<AgentStatus, "installedVersion">>("connect_agent", { agent: a, on: true }));
      setOpen(null);
    } catch (e) {
      setError(`Couldn't connect ${AGENT_NAMES[a]}: ${e}`);
    }
    setBusy(null);
  };

  return (
    <div className="welcome">
      <div className="wl-in">
        <div className="wl-orb">
          <span className="halo" />
          <Html html={welcomeOrb} />
        </div>
        <h1 className="wl-h">Welcome to Moonlet</h1>
        <p className="wl-p">A small orb on your screen that shows what your coding agents are doing, and lets you know the moment one needs you.</p>
        <div className="steps">
          <span className={anyConnected ? "" : "on"}><b>1</b>Connect your agents</span><i />
          <span className={anyConnected ? "on" : ""}><b>2</b>Start an agent</span><i />
          <span><b>3</b>Watch the orb</span>
        </div>
        <div className="wl-list">
          {AGENT_ORDER.map((a) => {
            const s = hub.agents?.find((x) => x.agent === a);
            const found = !!s?.installedVersion;
            const showing = !!s && open === a;
            return (
              <div className={`wl-a${showing ? " open" : ""}`} key={a}>
                <img src={LOGO[a]} alt="" />
                <div className="wl-id">
                  <div className="ag-n">{AGENT_NAMES[a]}</div>
                  <div className="lim-s">
                    {!s ? "Looking on this computer" : s.connected && a === "codex" ? CODEX_TRUST : found ? `Found, version ${s.installedVersion}` : "Not found on this computer"}
                  </div>
                </div>
                <div className="wl-act">
                  {s && !s.connected && (
                    <button className="wl-more" aria-expanded={showing} onClick={() => setOpen(showing ? null : a)}>
                      What it adds
                    </button>
                  )}
                  {s?.connected ? (
                    <span className="wl-ok"><Icon id="i-check" size={14} />Connected</span>
                  ) : (
                    <button className="btn solid" disabled={!s || busy !== null || !isTauri} onClick={() => void connect(a)}>
                      {busy === a ? "Connecting" : "Connect"}
                    </button>
                  )}
                </div>
                {showing && (
                  <div className="wl-code">
                    <div className="wl-ch">
                      {s.hooks.length} hooks in <code>{s.configPath}</code>, each running
                    </div>
                    <code className="wl-cmd">{breakable(s.command)}</code>
                    <div className="wl-ev">
                      {s.hooks.map((h) => (
                        <span key={h}>{h}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {error && <p className="ctl-note bad wl-err">{error}</p>}
        <div className="wl-f">
          <button className={`btn ${anyConnected ? "solid" : "ghost"}`} onClick={onDone}>{anyConnected ? "Continue" : "Skip for now"}</button>
        </div>
      </div>
    </div>
  );
}
