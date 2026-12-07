/**
 * Updates, from the app's side (the core does the work: src-tauri/src/update.rs). Once a day the orb asks
 * GitHub whether a newer Moonlet exists; if so it downloads it quietly, and a card says it's ready. The
 * update installs only when you choose Restart, in Settings or from the card, so the card comes back once a day
 * until you do, and quiet hours only hold it until they end.
 */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, type Dispatch } from "react";
import { isTauri } from "./live";
import { inQuietHours, isPaused, readPrefs } from "./prefs";
import type { Action } from "./store";
import { shouldTell } from "./updateCard";

export interface UpdateStatus {
  enabled: boolean;
  current: string;
  available: string | null;
  notes: string | null;
  ready: boolean;
}

const CHECKED = "moonlet.update.checkedAt";
/** The version the card last told of and when, as "version|time". */
const TOLD = "moonlet.update.told";
const DAY = 86_400_000;

/** Check once a day (not on every launch), download what's new in the background, then say so on a card. */
export function useAutoUpdate(dispatch: Dispatch<Action>) {
  useEffect(() => {
    if (!isTauri) return;
    const run = async () => {
      if (!readPrefs().checkUpdates) return;
      // Already downloaded and waiting for Restart: no need to ask GitHub again.
      let ready = await invoke<UpdateStatus>("update_status").catch(() => null);
      if (!ready?.ready) {
        if (Date.now() - (Number(localStorage.getItem(CHECKED)) || 0) < DAY) return;
        const found = await invoke<UpdateStatus>("check_update").catch(() => null);
        if (!found) return;
        localStorage.setItem(CHECKED, String(Date.now()));
        if (!found.available) return;
        ready = found.ready ? found : await invoke<UpdateStatus>("download_update").catch(() => null);
      }
      if (!ready?.ready || !ready.available) return;
      const t = Date.now();
      if (!shouldTell(localStorage.getItem(TOLD), ready.available, t)) return;
      // Paused or quiet: looked at again in three hours, not tomorrow.
      const p = readPrefs();
      if (isPaused(p) || inQuietHours(p)) return;
      localStorage.setItem(TOLD, `${ready.available}|${t}`);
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
