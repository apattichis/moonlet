/**
 * Tiny synthesized chimes, so there are no audio files to ship or license.
 * Each sound set shapes the same gestures in its own voice: rising when something wants you, falling when something
 * finished, a warm three-note rise when your streak carries on, and a longer, brighter rise with a sparkle on top for
 * a new medal, the most special of them.
 */
import type { Sound } from "./prefs";

let ctx: AudioContext | null = null;

/** A new audio context, or none where there's no Web Audio (macOS before 11.3 has only `webkitAudioContext`). */
export function audioContext(): AudioContext | null {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctx = w.AudioContext ?? w.webkitAudioContext;
  try {
    return Ctx ? new Ctx() : null;
  } catch {
    return null;
  }
}

type Kind = "approval" | "done" | "streak" | "medal";

interface Voice {
  notes: Record<Kind, readonly number[]>;
  /** Overtones as [frequency multiple, relative level, decay seconds]. */
  partials: readonly (readonly [number, number, number])[];
  gap: number;
}

const VOICES: Record<Exclude<Sound, "off">, Voice> = {
  // Clear and bright, like a struck glass.
  glass: {
    notes: { approval: [880, 1318.5], done: [783.99, 587.33], streak: [659.25, 783.99, 987.77], medal: [783.99, 987.77, 1174.66, 1567.98] },
    partials: [[1, 1, 0.9], [2.76, 0.18, 0.35]],
    gap: 0.085,
  },
  // Softer and rounder, a small bell.
  chime: {
    notes: { approval: [659.25, 987.77], done: [587.33, 440], streak: [523.25, 659.25, 783.99], medal: [587.33, 739.99, 880, 1174.66] },
    partials: [[1, 1, 1.2], [2, 0.3, 0.6], [3.01, 0.08, 0.3]],
    gap: 0.11,
  },
  // Low and airy, two moons passing.
  orbit: {
    notes: { approval: [440, 554.37, 659.25], done: [523.25, 392], streak: [392, 493.88, 587.33], medal: [440, 554.37, 659.25, 880] },
    partials: [[1, 1, 1.4], [1.5, 0.22, 0.9]],
    gap: 0.14,
  },
};

/** The sparkle over a medal's last note: a faint, high shimmer that fades slowly. */
const SPARKLE: readonly (readonly [number, number, number])[] = [[4.01, 0.07, 1.1], [6.02, 0.035, 0.8]];

export function chime(kind: Kind, sound: Sound = "glass", volume = 0.05) {
  if (sound === "off") return;
  const voice = VOICES[sound];
  ctx ??= audioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume();
  const start = ctx.currentTime + 0.01;
  const notes = voice.notes[kind];
  // A medal unfolds a little slower, so each note is heard.
  const gap = kind === "medal" ? voice.gap * 1.25 : voice.gap;
  notes.forEach((freq, i) => {
    const t = start + i * gap;
    const partials = kind === "medal" && i === notes.length - 1 ? [...voice.partials, ...SPARKLE] : voice.partials;
    for (const [mult, level, decay] of partials) {
      const osc = ctx!.createOscillator();
      const amp = ctx!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq * mult;
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(volume * level, t + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      osc.connect(amp).connect(ctx!.destination);
      osc.start(t);
      osc.stop(t + decay + 0.05);
    }
  });
}
