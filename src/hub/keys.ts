import { isLinux, isMac } from "../platform";

/** Shortcut keys in two spellings: the core's ("ctrl+alt+KeyM", shortcuts.rs) and key caps for people. */

const NAMED: Record<string, string> = {
  ctrl: "Ctrl", control: "Ctrl", alt: "Alt", option: "Alt", shift: "Shift", enter: "Enter", space: "Space",
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Backquote: "`", Minus: "-", Equal: "=",
  BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
};

/** "ctrl+alt+KeyM" as key caps: Ctrl, Alt, M (Kbd turns them into ⌃ ⌥ on a Mac). */
export function caps(keys: string): string[] {
  return keys.split("+").map((k) => {
    if (["super", "cmd", "meta", "command"].includes(k.toLowerCase())) return isMac ? "Cmd" : isLinux ? "Super" : "Win";
    if (/^Key[A-Z]$/.test(k)) return k.slice(3);
    if (/^Digit\d$/.test(k)) return k.slice(5);
    if (/^[a-z0-9]$/.test(k)) return k.toUpperCase();
    return NAMED[k] ?? NAMED[k.toLowerCase()] ?? k;
  });
}

/**
 * A key's code ("KeyK"), even where the keyboard doesn't say where the key sits (a remote desktop, some keyboard
 * tools): then it's worked out from the letter or number the key makes.
 */
export function codeOf(e: Pick<KeyboardEvent, "code" | "keyCode">): string {
  if (e.code && e.code !== "Unidentified") return e.code;
  if (e.keyCode >= 65 && e.keyCode <= 90) return `Key${String.fromCharCode(e.keyCode)}`;
  if (e.keyCode >= 48 && e.keyCode <= 57) return `Digit${e.keyCode - 48}`;
  return e.code;
}

/** The keys a key press makes, in the core's spelling: modifiers, then the key's code ("ctrl+alt+KeyK"). */
export function recorded(e: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "code" | "keyCode">): string {
  return [e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey && "shift", e.metaKey && "super", codeOf(e)].filter(Boolean).join("+");
}
