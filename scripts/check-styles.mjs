// Each window's styles become one stylesheet when Moonlet is built, so two files that style the same class on its own
// fight over it, and the file built last wins: the tour's picture stage lost its centring to the Progress page's Trail
// this way, though the preview (which loads a page's styles as it's opened) looked right. Run before every build.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

/** The style files a window loads: everything its entry imports, followed through its own modules. */
function stylesOf(entry) {
  const seen = new Set();
  const css = [];
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, spec] of readFileSync(file, "utf8").matchAll(/(?:import|from)\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const path = resolve(dirname(file), spec);
      if (spec.endsWith(".css")) {
        if (!css.includes(path)) css.push(path);
        continue;
      }
      const found = [`${path}.ts`, `${path}.tsx`, path, join(path, "index.ts"), join(path, "index.tsx")].find((p) => /\.tsx?$/.test(p) && existsSync(p));
      if (found) visit(found);
    }
  };
  visit(resolve(ROOT, entry));
  return css;
}

/**
 * Classes a file styles on their own: the whole selector is the class, perhaps with a state (`:hover`) or part. A rule
 * that only sets variables (the light theme's colours, each file its own) can't fight another file's, so it's left out.
 */
function plainClasses(file) {
  const out = new Set();
  const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, list, body] of css.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)) {
    if (body.split(";").every((d) => !d.trim() || d.trim().startsWith("--"))) continue;
    for (const sel of list.split(",")) {
      const m = sel.trim().match(/^\.([\w-]+)(?::{1,2}[\w-]+(?:\([^)]*\))?)*$/);
      if (m) out.add(m[1]);
    }
  }
  return out;
}

let bad = 0;
for (const [name, entry] of [["the orb", "src/main.tsx"], ["the hub", "src/hub/main.tsx"]]) {
  const files = stylesOf(entry);
  if (!files.length) {
    console.error(`check-styles: no styles found for ${name} (${entry})`);
    bad++;
    continue;
  }
  const where = new Map();
  for (const f of files) for (const c of plainClasses(f)) where.set(c, [...(where.get(c) ?? []), relative(ROOT, f).replace(/\\/g, "/")]);
  for (const [c, fs] of where) {
    if (fs.length > 1) {
      console.error(`check-styles: .${c} is styled on its own in ${fs.join(" and ")} (${name}); give one of them its own name`);
      bad++;
    }
  }
}
if (bad) process.exit(1);
console.log("check-styles: each window's styles keep to their own names");
