import { useEffect, useState } from "react";
import type { ThemeName, ThemePref } from "./theme";

const LIGHT_QUERY = "(prefers-color-scheme: light)";

export function useResolvedTheme(pref: ThemePref): ThemeName {
  const [system, setSystem] = useState<ThemeName>(() => (matchMedia(LIGHT_QUERY).matches ? "light" : "dark"));
  useEffect(() => {
    const m = matchMedia(LIGHT_QUERY);
    const onChange = () => setSystem(m.matches ? "light" : "dark");
    m.addEventListener("change", onChange);
    return () => m.removeEventListener("change", onChange);
  }, []);
  return pref === "system" ? system : pref;
}

/** A boolean that survives restarts (stored in localStorage). */
export function useStoredFlag(key: string, initial = false): [boolean, (update: (v: boolean) => boolean) => void] {
  const [value, setValue] = useState(() => {
    const raw = localStorage.getItem(key);
    return raw == null ? initial : raw === "1";
  });
  useEffect(() => localStorage.setItem(key, value ? "1" : "0"), [key, value]);
  return [value, setValue];
}

/**
 * True while the computer runs on battery, where the system says (Chromium's Battery Status API; WebKit doesn't
 * offer it, so a Mac always reads as plugged in). Development builds can pretend with moonlet.dev.onBattery.
 */
export function useOnBattery(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (import.meta.env.DEV && localStorage.getItem("moonlet.dev.onBattery") === "1") return setOn(true);
    type Battery = EventTarget & { charging: boolean };
    const nav = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    if (!nav.getBattery) return;
    let battery: Battery | undefined;
    const update = () => battery && setOn(!battery.charging);
    void nav.getBattery().then((b) => {
      battery = b;
      update();
      b.addEventListener("chargingchange", update);
    }, () => {});
    return () => battery?.removeEventListener("chargingchange", update);
  }, []);
  return on;
}

/** Current time, refreshed every `intervalMs`; `null` while nothing on screen shows the time. */
export function useNow(intervalMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (intervalMs === null) return;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
