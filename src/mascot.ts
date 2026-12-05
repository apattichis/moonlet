/**
 * The mascot: one of the orb's moonlets come to life. Your agents already circle the orb as small moons;
 * this one brings Moonlet's own cards and wears the face of the moment (hello when you come back, a
 * sunrise yawn in the morning, a cheer for a medal, a worried look when your streak is at risk). Agent
 * alerts never carry it: those stay your agents' own.
 *
 * Drawn by Codex as one sheet so every expression is the same character (design/mascot/sheet.png, brief
 * beside it), cut into these images by size and position alike.
 */
import cheer from "./assets/mascot/cheer.png";
import curious from "./assets/mascot/curious.png";
import hello from "./assets/mascot/hello.png";
import neutral from "./assets/mascot/neutral.png";
import proud from "./assets/mascot/proud.png";
import sleepy from "./assets/mascot/sleepy.png";
import sunrise from "./assets/mascot/sunrise.png";
import worried from "./assets/mascot/worried.png";
import type { Mood } from "./types";

export const MASCOT: Record<Mood, string> = { neutral, hello, sunrise, cheer, proud, worried, sleepy, curious };

/** Decoded copies, kept so the browser holds them: a card's first frame never pays for a decode. */
const warm: HTMLImageElement[] = [];

/** Decode every expression once the window is idle (a first decode costs a frame on a fast screen). */
export function warmMascot() {
  if (warm.length) return;
  const go = () =>
    Object.values(MASCOT).forEach((src) => {
      const img = new Image();
      img.src = src;
      warm.push(img);
      void img.decode().catch(() => {});
    });
  if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 5_000 });
  else setTimeout(go, 1_000);
}
