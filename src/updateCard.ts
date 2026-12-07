/** When the "update ready" card speaks (src/updates.ts), kept apart so it can be tested without the app. */
const DAY = 86_400_000;

/** Tell of this version now if it's new to you, or again once a day until it's installed. */
export function shouldTell(told: string | null, version: string, now: number): boolean {
  const [v, at] = (told ?? "").split("|");
  return v !== version || now - (Number(at) || 0) >= DAY;
}
