import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { isTauri } from "../live";
import { isLinux, isMac } from "../platform";
import { PANEL_KEYS, setPref, usePrefs, type PanelAction } from "../prefs";
import { caps, codeOf, recorded } from "./keys";
import { Kbd, Row } from "./ui";

/** One action's keys, as the core keeps them (shortcuts.rs). */
export interface Binding {
  action: string;
  keys: string;
  defaultKeys: string;
  /** Another app holds these keys. */
  taken: boolean;
}

const LABELS: Record<string, [string, string]> = {
  panel: ["Go to a chat", "Tap for the one that needs you most, or hold and tap to choose"],
  hub: ["Open the hub", "Press it again to close. In the hub, 1 to 5 are its pages"],
};

/** The browser preview's bindings (the defaults). */
const PREVIEW: Binding[] = [
  ["panel", "alt+Backquote"],
  ["hub", "alt+KeyQ"],
].map(([action, keys]) => ({ action, keys, defaultKeys: keys, taken: false }));

/** What you can do to the chat you're on while the panel is open: Alt, which the shortcut already holds, and a letter you pick. */
const PANEL: [PanelAction, string, string][] = [
  ["approve", "Approve", "A request, for agents you allow to be answered here"],
  ["deny", "Deny", "A request, the other way"],
  ["clear", "Clear", "Off the list. It's still in its app, and in History"],
  ["back", "Bring back", "The last chat you cleared"],
];

const MODIFIERS = ["Control", "Alt", "Shift", "Meta", "AltGraph"];

/**
 * While `on`, the next key press goes to `onKey` instead of anywhere else, and Moonlet's own shortcuts are off, so
 * pressing one records it. Esc, or leaving the window, stops.
 */
function useRecorder(on: boolean, onKey: (e: KeyboardEvent) => void, stop: () => void) {
  const handlers = useRef({ onKey, stop });
  handlers.current = { onKey, stop };
  useEffect(() => {
    if (!on) return;
    if (isTauri) void invoke("pause_shortcuts", { paused: true }).catch(() => {});
    const key = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return handlers.current.stop();
      if (!MODIFIERS.includes(e.key)) handlers.current.onKey(e); // a modifier alone waits for the key itself
    };
    const leave = () => handlers.current.stop();
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", leave);
      if (isTauri) void invoke("pause_shortcuts", { paused: false }).catch(() => {});
    };
  }, [on]);
}

/** A shortcut's keys as a button that records new ones, with Reset when they aren't the defaults. */
function Keys({ label, keys, recording, taken, changed, onRecord, onReset }: { label: string; keys: string[]; recording: boolean; taken?: boolean; changed: boolean; onRecord: () => void; onReset: () => void }) {
  return (
    <span className="sc">
      {changed && !recording && (
        <button className="sc-reset" onClick={onReset}>
          Reset
        </button>
      )}
      <button className={`sc-keys${recording ? " rec" : ""}${taken ? " off" : ""}`} aria-label={recording ? `Recording keys to ${label.toLowerCase()}` : `Change the keys to ${label.toLowerCase()}`} onClick={onRecord}>
        {recording ? <span className="sc-hint">Press keys</span> : <Kbd keys={keys} />}
      </button>
    </span>
  );
}

/** Settings > Shortcuts: every key Moonlet listens to, each changed with a click, except Esc. */
export function ShortcutRows() {
  const prefs = usePrefs();
  const letters = prefs.panelKeys;
  const [list, setList] = useState<Binding[]>(isTauri ? [] : PREVIEW);
  /** What's being recorded: a global action ("panel", "hub") or one in the panel ("approve"). */
  const [recording, setRecording] = useState<string | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const tell = (id: string, text: string) => setProblem((p) => ({ ...p, [id]: text }));
  useEffect(() => {
    if (isTauri) void invoke<Binding[]>("shortcut_list").then(setList, () => {});
  }, []);

  const saveGlobal = async (action: string, keys: string) => {
    if (!isTauri) {
      setList((l) => l.map((b) => (b.action === action ? { ...b, keys } : b)));
      return true;
    }
    try {
      setList(await invoke<Binding[]>("set_shortcut", { action, keys }));
      tell(action, "");
      return true;
    } catch (e) {
      tell(action, String(e));
      return false;
    }
  };

  /** Alt and this key are free: no other app holds them for the whole system (it would get every press first). */
  const free = (code: string) => (isTauri ? invoke<boolean>("keys_free", { keys: `alt+${code}` }).catch(() => true) : Promise.resolve(true));

  // The letters as they are, checked against other apps: one another app holds does nothing in the panel.
  const [held, setHeld] = useState<Partial<Record<PanelAction, boolean>>>({});
  useEffect(() => {
    if (!isTauri) return;
    let current = true;
    void Promise.all(PANEL.map(async ([a]) => [a, !(await free(letters[a]))] as const)).then((r) => current && setHeld(Object.fromEntries(r)));
    return () => {
      current = false;
    };
    // The four letters are what matter; the object itself is new on every change to any preference.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letters.approve, letters.deny, letters.clear, letters.back]);

  /** A letter for the panel: one of its own, never a global Alt shortcut of Moonlet's, and never one another app holds. */
  const saveLetter = async (action: PanelAction, code: string) => {
    if (!/^(Key[A-Z]|Digit\d)$/.test(code)) return tell(action, "Pick a letter or a number");
    const key = caps(code)[0];
    const twin = PANEL.find(([other]) => other !== action && letters[other] === code);
    if (twin) return tell(action, `Alt ${key} is already ${twin[1]}`);
    const global = list.find((b) => b.keys === `alt+${code}`);
    if (global) return tell(action, `Alt ${key} is already ${LABELS[global.action]?.[0] ?? global.action}`);
    if (!(await free(code))) return tell(action, `Another app already uses Alt ${key}, so Moonlet would never get it. Pick another letter`);
    setPref("panelKeys", { ...letters, [action]: code });
    tell(action, "");
    setRecording(null);
  };

  useRecorder(
    recording !== null,
    (e) => {
      const id = recording!;
      if (id in LABELS) {
        if (!e.ctrlKey && !e.altKey && !e.metaKey) return tell(id, `Add Ctrl, Alt or ${isMac ? "Cmd" : isLinux ? "Super" : "the Windows key"}, so typing never sets it off`);
        void saveGlobal(id, recorded(e)).then((ok) => ok && setRecording(null));
      } else void saveLetter(id as PanelAction, codeOf(e));
    },
    () => setRecording(null),
  );

  const record = (id: string) => {
    tell(id, "");
    setRecording((r) => (r === id ? null : id));
  };
  const note = (id: string, sub: string, taken = false) =>
    problem[id] || (recording === id ? "Press the new keys, or Esc to keep these" : taken ? "Another app already uses these keys. Click to choose others" : sub);

  return (
    <>
      <div className="grp-l">From any app</div>
      {list.map((b) => {
        const [label, sub] = LABELS[b.action] ?? [b.action, ""];
        return (
          <Row key={b.action} label={label} sub={note(b.action, sub, b.taken)}>
            <Keys label={label} keys={caps(b.keys)} recording={recording === b.action} taken={b.taken} changed={b.keys !== b.defaultKeys} onRecord={() => record(b.action)} onReset={() => void saveGlobal(b.action, b.defaultKeys)} />
          </Row>
        );
      })}
      <div className="grp-l sc-group">In the panel, on the chat you're on</div>
      {PANEL.map(([action, label, sub]) => (
        <Row key={action} label={label} sub={note(action, sub, held[action])}>
          <Keys
            label={label}
            keys={caps(`alt+${letters[action]}`)}
            recording={recording === action}
            taken={held[action]}
            changed={letters[action] !== PANEL_KEYS[action]}
            onRecord={() => record(action)}
            onReset={() => setPref("panelKeys", { ...letters, [action]: PANEL_KEYS[action] })}
          />
        </Row>
      ))}
      <Row label="Close" sub="The panel or the hub, back to where you were. Always Esc">
        <span className="sc">
          <Kbd keys={["Esc"]} />
        </span>
      </Row>
      <div className="st-f">
        <span>Click any key to change it.</span>
      </div>
    </>
  );
}
