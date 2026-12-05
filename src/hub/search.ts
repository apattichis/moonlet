/**
 * A forgiving search for a short list, such as Settings: every word you type has to match one of an item's words,
 * by how it starts, somewhere inside it, or with a typo or two. Instant for a list this size.
 */

/** Lower case words, without accents or punctuation. */
export const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);

/** Edits from `a` to `b` (add, drop or change a letter, or swap two side by side), or `max + 1` once it's past `max`. */
export function edits(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      row.push(v);
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/** How many typos a word of this length may carry: none in very short words, where any letter changes the meaning. */
const allowed = (n: number) => (n >= 7 ? 2 : n >= 4 ? 1 : 0);

/** One typed word against one word of the item: it starts it, sits in it, or is a typo or two away from it (or its start). */
function near(typed: string, word: string): boolean {
  if (word.startsWith(typed) || (typed.length >= 3 && word.includes(typed))) return true;
  const max = allowed(typed.length);
  return max > 0 && (edits(typed, word, max) <= max || edits(typed, word.slice(0, typed.length), max) <= max);
}

/** Whether `text` (an item's label, its line and the other words people use for it) answers `query`. Empty matches all. */
export function matches(query: string, text: string): boolean {
  const typed = words(query);
  if (!typed.length) return true;
  const own = words(text);
  return typed.every((t) => own.some((w) => near(t, w)));
}
