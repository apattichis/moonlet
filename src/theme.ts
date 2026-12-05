import type { Status } from "./types";

export type ThemeName = "dark" | "light";
export type ThemePref = ThemeName | "system";

interface OrbPalette {
  /** Body gradient: highlight, middle, edge. */
  b0: string;
  b1: string;
  b2: string;
  /** Glossy highlight strength, like a glass bead. */
  specO: number;
  /** Soft shading just inside the rim, for depth. */
  depth: string;
  rimO: number;
  track: string;
  /** Moonlight: usage arcs and the center planet. */
  moon: string;
  /** Usage running low. */
  ember: string;
  p0: string;
  p1: string;
}

/*
 * Palette: a cool obsidian body lit by moonlight. Status colors are luminous
 * and each gets a halo of its own color, so moonlets read as small lights.
 */
export const ORB: Record<ThemeName, OrbPalette> = {
  dark: {
    b0: "#3B3E47",
    b1: "#17181C",
    b2: "#07080A",
    specO: 0.2,
    depth: "rgba(0,0,0,.38)",
    rimO: 0.24,
    track: "rgba(255,255,255,.075)",
    moon: "#DCE3F0",
    ember: "#FF8A70",
    p0: "#FFFFFF",
    p1: "#B7BFCD",
  },
  light: {
    b0: "#FFFFFF",
    b1: "#F2F3F6",
    b2: "#D3D7DF",
    specO: 0.7,
    depth: "rgba(16,24,40,.06)",
    rimO: 0.95,
    track: "rgba(16,24,40,.1)",
    moon: "#3D4554",
    ember: "#CC4A2F",
    p0: "#4A5160",
    p1: "#171A21",
  },
};

/** [highlight, base] for each status sphere. */
export const STATUS: Record<ThemeName, Record<Status, readonly [string, string]>> = {
  dark: { working: ["#FFFFFF", "#B7BFCD"], "needs-you": ["#FFE3AA", "#F5A524"], done: ["#D2F5DD", "#52C47E"], idle: ["#7E838C", "#454951"] },
  light: { working: ["#4A5160", "#171A21"], "needs-you": ["#FFD07A", "#E08A00"], done: ["#7FD6A0", "#23944F"], idle: ["#C9CDD4", "#9CA1AA"] },
};

/** Usage below this percentage turns coral. */
export const LOW_USAGE = 20;

/**
 * What's left of an agent's plan, by the window that runs out first: the 5-hour or the weekly, whichever an
 * agent reports (Codex often reports only the week).
 */
export function tightest(u?: { fiveHour?: { leftPct: number }; weekly?: { leftPct: number } }): number | undefined {
  const left = [u?.fiveHour?.leftPct, u?.weekly?.leftPct].filter((x): x is number => x != null);
  return left.length ? Math.min(...left) : undefined;
}

export const spring = { type: "spring", stiffness: 420, damping: 34, mass: 0.9 } as const;
