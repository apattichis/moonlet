/**
 * The day your year in review opens (14 December at 10:30, or the first time after it that Moonlet runs). At a calm moment (no
 * agent working or waiting, nothing full screen, not paused or in quiet hours, and you at the computer) the orb reads
 * the year first, so nothing waits on it later, then shows Moonlet's card with the cheering moonlet and a chime. A
 * few seconds on, the hub opens on it by itself. Both happen once; after that it waits on Overview
 * (docs/plans/2026-12-05-wrapped-design.md).
 */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, type Dispatch } from "react";
import { HERE_MS } from "./nudges";
import { isTauri } from "./live";
import { inQuietHours, isPaused, readPrefs } from "./prefs";
import type { Action } from "./store";
import type { Session } from "./types";
import { announcedKey, onboarding, season, seenKey, type Year } from "./hub/wrapped/year";

const FIRST_LOOK_MS = 20_000;
const EVERY_MS = 60_000;
/** The card's moment before the hub opens. */
const THEN_OPEN_MS = 5_000;
/** A year with fewer working days than this gets no moment (it still waits on Overview). */
const ENOUGH_DAYS = 3;

export function useWrappedMoment(dispatch: Dispatch<Action>, sessions: Session[]) {
  const latest = useRef(sessions);
  latest.current = sessions;
  useEffect(() => {
    if (!isTauri) return;
    let reading = false;
    const look = async () => {
      const s = season();
      if (!s.open || !s.ready || reading || onboarding() || localStorage.getItem(announcedKey(s.year)) || localStorage.getItem(seenKey(s.year))) return;
      const prefs = readPrefs();
      if (isPaused(prefs) || inQuietHours(prefs) || latest.current.some((x) => x.status === "working" || x.status === "needs-you")) return;
      const [idle, full] = await Promise.all([invoke<number | null>("idle_ms").catch(() => null), invoke<boolean>("busy").catch(() => false)]);
      if (full || (idle !== null && idle > HERE_MS)) return;
      reading = true;
      const year = await invoke<Year>("wrapped", { year: s.year }).catch(() => null);
      reading = false;
      if (!year || year.days.length < ENOUGH_DAYS || localStorage.getItem(announcedKey(s.year))) return;
      localStorage.setItem(announcedKey(s.year), String(Date.now()));
      const now = Date.now();
      dispatch({
        type: "notify",
        notice: { id: `wrapped:${s.year}`, sessionId: `wrapped:${s.year}`, agent: "claude", kind: "nudge", project: `Your ${s.year} recap is ready`, text: "Your year with your agents, in a few slides.", at: now, page: "wrapped", mood: "cheer" },
        quiet: false,
      });
      setTimeout(() => {
        if (localStorage.getItem(seenKey(s.year))) return;
        void invoke("open_hub", { page: "wrapped" }).catch(() => {});
        // Its card has done its job; any other card stays.
        dispatch({ type: "remove", id: `wrapped:${s.year}` });
      }, THEN_OPEN_MS);
    };
    const first = setTimeout(() => void look(), FIRST_LOOK_MS);
    const every = setInterval(() => void look(), EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [dispatch]);
}
