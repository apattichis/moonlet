/** The computer Moonlet runs on, for the few words and keys that differ between macOS, Linux and Windows. */
export const isLinux = typeof navigator !== "undefined" && /Linux|X11/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Keyboard names as each system prints them: Control, Option and Return are ⌃ ⌥ ↩ on a Mac. */
const MAC_KEYS: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Enter: "↩", Cmd: "⌘" };
export const keyName = (k: string) => (isMac ? (MAC_KEYS[k] ?? k) : k);
