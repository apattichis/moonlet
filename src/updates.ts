/**
 * Updates, from the app's side (the core does the work: src-tauri/src/update.rs). Once a day the orb asks
 * GitHub whether a newer Moonlet exists; if so it downloads it quietly, and a card says it's ready. The
 * update installs only when you choose Restart, in Settings or from the card.
 */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, type Dispatch } from "react";
import { isTauri } from "./live";
import { inQuietHours, isPaused, readPrefs } from "./prefs";
import type { Action } from "./store";

export interface UpdateStatus {
  enabled: boolean;
  current: string;
  available: string | null;
  notes: string | null;
  ready: boolean;
}

const CHECKED = "moonlet.update.checkedAt";
const TOLD = "moonlet.update.told";
const DAY = 86_400_000;

/** Check once a day (not on every launch), download what's new in the background, then say so on a card. */
export function useAutoUpdate(dispatch: Dispatch<Action>) {
  useEffect(() => {
    if (!isTauri) return;
    const run = async () => {
      if (!readPrefs().checkUpdates) return;
      if (Date.now() - (Number(localStorage.getItem(CHECKED)) || 0) < DAY) return;
      const found = await invoke<UpdateStatus>("check_update").catch(() => null);
      if (!found) return;
      localStorage.setItem(CHECKED, String(Date.now()));
      if (!found.available) return;
      const ready = found.ready ? found : await invoke<UpdateStatus>("download_update").catch(() => null);
      if (!ready?.ready || localStorage.getItem(TOLD) === ready.available) return;
      const p = readPrefs();
      if (isPaused(p) || inQuietHours(p)) return;
      localStorage.setItem(TOLD, ready.available!);
      const t = Date.now();
      dispatch({ type: "notify", quiet: false, notice: { id: `nudge:update:${t}`, sessionId: `nudge:update:${t}`, agent: "claude", kind: "nudge", project: `Moonlet ${ready.available} is ready`, text: "Restart to update. It takes a few seconds.", at: t, page: "settings" } });
    };
    const first = setTimeout(() => void run(), 60_000);
    const every = setInterval(() => void run(), 3 * 3_600_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [dispatch]);
}
