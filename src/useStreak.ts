/**
 * The streak on the orb: the trail it wears, and the moment that plays with the day's first finished task
 * (streak.ts). Nothing runs between moments; the history is read when Moonlet starts and when one is due.
 */
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { dateKey, Days, type History } from "./hub/model";
import { isTauri } from "./live";
import { warmDust } from "./moondust";
import { isPaused, readPrefs } from "./prefs";
import { due, LEDGER_KEY, momentFor, readLedger, type Ledger, type Moment } from "./streak";

/** After the task's own card has landed. */
const AFTER_CARD_MS = 1_400;
/** While it can't play (you're away, a game is in front), how often it looks again. */
const RETRY_MS = 4_000;
/** You're here: you touched the keyboard or mouse this recently. */
const HERE_MS = 60_000;
const SHOW_MS = 4_600;
const SHOW_NEWS_MS = 7_000;

const load = () => readLedger(localStorage.getItem(LEDGER_KEY));
const today = () => dateKey(new Date());

async function streakNow() {
  const history = await invoke<History>("history").catch(() => null);
  return history ? new Days(history.days).streakInfo() : null;
}

export function useStreak({ doneToday, busy }: { doneToday: number; busy: boolean }) {
  const [ledger, setLedger] = useState<Ledger>(load);
  const [moment, setMoment] = useState<Moment | null>(null);
  const [held, hold] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const save = useCallback((l: Ledger) => {
    localStorage.setItem(LEDGER_KEY, JSON.stringify(l));
    setLedger(l);
  }, []);

  /** The streak as it is now, from the history: so the orb wears the right trail, and the panel's warning is true. */
  const refresh = useCallback(() => {
    if (isTauri) void streakNow().then((s) => s && save({ ...load(), longest: s.longest, current: s.current }));
  }, [save]);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    if (!isTauri || !due(load(), today(), doneToday, readPrefs().streakMoments)) return;
    let gone = false;
    let timer = 0;
    const play = async () => {
      const prefs = readPrefs();
      if (gone || !due(load(), today(), doneToday, prefs.streakMoments)) return;
      const again = () => void (timer = window.setTimeout(() => void play(), RETRY_MS));
      const [idle, full] = await Promise.all([invoke<number | null>("idle_ms").catch(() => null), prefs.quietFullscreen ? invoke<boolean>("busy").catch(() => false) : false]);
      if (gone) return;
      if (busyRef.current || isPaused(prefs) || full || (idle !== null && idle > HERE_MS)) return again();
      const s = await streakNow();
      if (gone) return;
      // The day counts a moment after the task does; a history that can't be read is tried again.
      if (!s?.today || !s.current) return again();
      const l = load();
      const m = momentFor(s, l.trail);
      // The dust gets ready first, while nothing moves; then it all starts together.
      warmDust();
      await new Promise((ok) => setTimeout(ok, 160));
      if (gone) return;
      if (busyRef.current) return again();
      save({ day: today(), trail: Math.max(l.trail, m.trail?.days ?? 0), longest: s.longest, current: s.current });
      setMoment(m);
    };
    timer = window.setTimeout(() => void play(), AFTER_CARD_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [doneToday, save]);

  // It leaves by itself, unless you're on it.
  useEffect(() => {
    if (!moment || held) return;
    const t = setTimeout(() => setMoment(null), moment.trail || moment.full ? SHOW_NEWS_MS : SHOW_MS);
    return () => clearTimeout(t);
  }, [moment, held]);

  const dismiss = useCallback(() => {
    hold(false);
    setMoment(null);
  }, []);
  return { ledger, moment, hold, dismiss, refresh, countsToday: ledger.day === today() };
}
