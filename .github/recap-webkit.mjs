// Plays the recap in WebKit, the engine of a Mac's WebView, from the dev server's made-up year: every slide on screen
// once its animations are done, and every slide's exported picture. Fails on a page error, a missing slide or a
// picture that isn't full size. Run by recap-check.sh:   node recap-webkit.mjs <dev server url> <out dir>
import { webkit } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [base = "http://localhost:1420", out = "recap-webkit"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(`page: ${e.message}`));
page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

// The preview's made-up year, on a pretend 15 December (development builds only).
await page.goto(`${base}/hub.html?page=wrapped&today=2026-12-15`);
await page.getByRole("button", { name: "Let's go" }).click({ timeout: 30000 });
// Play or hold the story (Space), whatever it's doing now: a slow machine never lets a slide move on by itself first.
const play = async (on) => {
  const held = await page.evaluate(() => document.querySelector(".wr-player")?.classList.contains("wr-paused") ?? false);
  if (held === on) await page.keyboard.press("Space");
};
await play(false);
const slides = [];
for (let i = 1; i <= 14; i++) {
  // Its animations run, then it holds still for the picture and the export.
  await play(true);
  await page.waitForTimeout(2600);
  await play(false);
  const n = String(i).padStart(2, "0");
  await page.locator(".wr-box").first().screenshot({ path: `${out}/screen-${n}.png` });
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.getByRole("button", { name: "Save image" }).click()]);
  const file = `${out}/export-${n}-${download.suggestedFilename()}`;
  await download.saveAs(file);
  // A PNG's size is in its header: width at byte 16, height at byte 20.
  const head = readFileSync(file);
  slides.push({ name: download.suggestedFilename(), width: head.readUInt32BE(16), height: head.readUInt32BE(20) });
  if (download.suggestedFilename().includes("-card")) break;
  await page.keyboard.press("ArrowRight");
}
await browser.close();

const small = slides.filter((s) => s.width !== 1080 || s.height !== 1920);
const report = { engine: `webkit ${browser.version()}`, slides, errors, small };
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ engine: report.engine, slides: slides.length, errors, small }, null, 2));
process.exit(slides.length === 12 && errors.length === 0 && small.length === 0 ? 0 : 1);
