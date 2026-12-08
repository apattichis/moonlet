// Moonlet's shortcut with real key presses, on a Windows machine that's thrown away after (Actions > Mac check, where:
// windows). It runs the debug app in a folder of its own and reads its window over a debug port, which is built in
// (keys-config.mjs): WebView2 ignores one given from outside when it runs as an administrator, as it does here.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, futimesSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";

const OUT = join(process.cwd(), "keys-out"), DIR = join(OUT, "data"), PORT = 9444;
const EXE = join(process.cwd(), "src-tauri/target/debug/moonlet.exe");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
// Codex's folder of its own too: the logs the Auto-review check writes are never a real chat's.
const CODEX = join(OUT, "codex");
const env = { ...process.env, MOONLET_TEST_DIR: DIR, MOONLET_TEST_KEYS: "1", CODEX_HOME: CODEX };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const press = (...a) => spawnSync("python", ["-I", ".github/press.py", ...a], { encoding: "utf8" }).stdout.trim();
let passed = 0, failed = 0;
const check = (name, ok, got) => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got: ${JSON.stringify(got)}`}`);
};

const other = spawn("notepad.exe", [], { stdio: "ignore" });
await sleep(4000);
// Without Moonlet: does this machine hand out shortcuts on simulated keys at all?
console.log("control:", press("control`", "controla"), "| in front:", spawnSync("tasklist", ["/FI", `PID eq ${press("front").split(" ")[1]}`, "/NH"], { encoding: "utf8" }).stdout.trim());
const app = spawn(EXE, [], { env, stdio: ["ignore", "pipe", "pipe"] });
let said = "";
for (const out of [app.stdout, app.stderr]) out.on("data", (d) => (said = (said + d).slice(-4000)));
let ws, id = 0;
const waiting = new Map();
for (let k = 0; k < 240 && !ws && app.exitCode === null; k++) {
  try {
    const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page" && !/hub\.html/.test(t.url));
    if (page) {
      ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
    }
  } catch {
    ws = undefined;
  }
  await sleep(500);
}
if (!ws) {
  const run = (c) => spawnSync("cmd", ["/c", c], { encoding: "utf8" }).stdout;
  console.log("exit", app.exitCode, app.signalCode);
  console.log("said", said);
  console.log("files", run(`dir /s /b "${DIR}"`));
  console.log("processes", run('tasklist | findstr /i "moonlet msedgewebview2 notepad explorer"'));
  console.log("ports", run(`netstat -ano | findstr ${PORT}`));
  for (const f of ["logs/Moonlet.log", "logs/moonlet.log"]) try { console.log(readFileSync(join(DIR, f), "utf8").slice(-3000)); } catch {}
  process.exit(1);
}
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  waiting.get(d.id)?.(d);
  waiting.delete(d.id);
};
const cdp = (method, params = {}) => new Promise((ok) => { const n = ++id; waiting.set(n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (code) => (await cdp("Runtime.evaluate", { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true })).result?.result?.value;
const logOf = (s) => join(OUT, `log-${s}.jsonl`);
const ev = (s, name, more = {}) => JSON.stringify({ hook_event_name: name, session_id: s, cwd: "C:\\tmp\\storefront", transcript_path: logOf(s), ...more });
const hook = (event) => spawnSync(EXE, ["hook", "claude"], { env, input: event, encoding: "utf8", timeout: 20000 });
const hookLater = (event) => new Promise((ok) => {
  const p = spawn(EXE, ["hook", "claude"], { env });
  let o = "";
  p.stdout.on("data", (d) => (o += d));
  p.on("close", () => ok(o.trim()));
  p.stdin.end(event);
});
const chat = (s, title, prompt) => {
  writeFileSync(logOf(s), "");
  hook(ev(s, "SessionStart", { source: "startup" }));
  appendFileSync(logOf(s), JSON.stringify({ type: "custom-title", customTitle: title }) + "\n");
  hook(ev(s, "UserPromptSubmit", { prompt }));
};
const A = "a1a1a1a1-0000-4000-8000-000000000004", B = "b1b1b1b1-0000-4000-8000-000000000003";
try {
  await js(`localStorage.setItem("moonlet.prefs", JSON.stringify({ sound: "off" })); localStorage.setItem("moonlet.welcomed", "1"); return 1`);
  await sleep(2500);
  // The welcome, if it opened, isn't part of this.
  spawnSync("powershell", ["-NoProfile", "-Command", `(New-Object -ComObject WScript.Shell).AppActivate(${other.pid})`]);
  await js(`await window.__TAURI_INTERNALS__.invoke("set_approvals", { claude: true, codex: true }).catch(() => {}); return 1`);
  chat(A, "Checkout", "Build the checkout page please");
  chat(B, "Deploy script", "Run the migration for me please");
  await sleep(900);
  let asked = hookLater(ev(B, "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm run migrate" } }));
  await sleep(1800);
  const list = await js(`return await window.__TAURI_INTERNALS__.invoke("shortcut_list")`);
  console.log("the shortcut:", JSON.stringify(list));
  const st = () => js(`const e = document.activeElement; return { open: !!document.querySelector(".panel-body"), chat: e?.dataset?.chat ?? null, focus: document.hasFocus() }`);
  const K = "`";
  const mine = () => press("front").split(" ")[1] === String(app.pid);
  const only = (...k) => press(...k);
  const front = async () => { spawnSync("powershell", ["-NoProfile", "-Command", `(New-Object -ComObject WScript.Shell).AppActivate(${other.pid})`]); await sleep(500); };

  const lines = () => { try { return readFileSync(join(DIR, "logs", "chats.log"), "utf8").split("\n"); } catch { return []; } };
  const opened = () => lines().filter((l) => /opened: /.test(l)).map((l) => l.slice(24, 32));
  const panels = () => lines().filter((l) => /panel open/.test(l)).length;
  const at = (l) => new Date(l.slice(0, 23).replace(" ", "T")).getTime();
  const took = { panel: [], open: [] };
  /** Hold Alt and tap, as long as you like. */
  const hold = async (wait = 420) => { const n = panels(); const t = Number(press("+alt", "now", K).split("\n")[0]); await sleep(wait); if (!mine()) { press("-alt"); throw new Error("it didn't come forward: " + press("front")); } const l = lines().filter((x) => /panel open/.test(x)); if (l.length > n) took.panel.push(at(l[n]) - t); };
  const letGo = async (wait = 900) => { const n = opened().length, t = Number(press("-alt", "now")); await sleep(wait); const l = lines().filter((x) => /opened: /.test(x)); if (l.length > n) took.open.push(at(l[n]) - t); };
  let s, n;
  await hold();
  s = await st();
  check("holding Alt shows the panel, on the chat that needs you, with the keyboard in it", s?.open && s.chat === B && s.focus, s);
  await letGo();
  check("letting go opens that chat and closes the panel", opened().at(-1) === "b1b1b1b1" && opened().length === 1 && !(await st())?.open, [opened(), await st()]);
  n = panels(); press("+alt", K, "-alt"); await sleep(900);
  check("a quick tap goes straight to the other chat, with no panel", opened().at(-1) === "a1a1a1a1" && panels() === n, [opened(), panels() - n]);
  await hold(); const one = (await st())?.chat; only(K); await sleep(350); s = await st();
  check("tapping again moves on", s?.open && s.chat && s.chat !== one, [one, s]);
  const there = s?.chat ?? ""; await letGo();
  check("and letting go opens exactly that chat", opened().at(-1) === there.slice(0, 8) && !(await st())?.open, [opened(), there]);
  n = opened().length;
  for (let k = 0; k < 6; k++) { press("+alt", K, ...(k % 2 ? [K] : []), "-alt"); await sleep(650); }
  check("six quick goes in a row: six chats opened, nothing left open", opened().length === n + 6 && !(await st())?.open, [opened().length - n, await st()]);
  n = opened().length; await front(); const before = press("front"); await hold(); only("esc"); await sleep(400); press("-alt"); await sleep(700);
  check("Esc while holding cancels: no chat opens, the panel closes", opened().length === n && !(await st())?.open, [opened().length - n, await st()]);
  await front(); await hold(700); await js(`[...document.querySelectorAll(".panel-body [data-chat]")].find((e) => e.dataset.chat === "${B}")?.focus(); return 1`); await sleep(500); only("d"); await sleep(500); press("-alt"); await sleep(900);
  const no = await Promise.race([asked, sleep(6000).then(() => "nothing")]);
  check("Alt D denies the request (a made-up one)", /"behavior":"deny"/.test(no), no);
  check("after an answer, letting go takes you back and opens no chat", opened().length === n && !(await st())?.open && press("front") === before, [opened().length - n, before, press("front")]);
  asked = hookLater(ev(B, "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm test" } }));
  await sleep(1800);
  await hold(900); only("a"); await sleep(500); press("-alt");
  const yes = await Promise.race([asked, sleep(6000).then(() => "nothing")]);
  check("it asked again, so a tap goes to it, and Alt A approves", /"behavior":"allow"/.test(yes), yes);
  await sleep(700); await front(); press("+alt", "q", "-alt"); await sleep(1500);
  check("Alt Q is heard", lines().some((l) => /shortcut: the hub/.test(l)), lines().slice(-4));
  console.log("ms from the key to the panel:", took.panel.join(", "), "| ms from letting go to opening the chat:", took.open.join(", "));

  // The orb dragged with the real mouse: the point pressed stays under the pointer all the way, and it stays put after.
  await front();
  const orbAt = () => js(`const r = document.querySelector(".orb-btn").getBoundingClientRect(), d = devicePixelRatio; return [Math.round((screenX + r.left + r.width / 2) * d), Math.round((screenY + r.top + r.height / 2) * d)]`);
  const mid = await js(`return [Math.round((screen.availWidth / 2) * devicePixelRatio), Math.round((screen.availHeight / 2) * devicePixelRatio)]`);
  const from = await orbAt();
  press(`drag:${from[0]},${from[1]},${mid[0]},${mid[1]}`);
  await sleep(600);
  const held = await orbAt();
  press(`up:${mid[0]},${mid[1]}`);
  check("dragging with the mouse, the orb stays right under the pointer", Math.hypot(held[0] - mid[0], held[1] - mid[1]) <= 3, { from, pointer: mid, orb: held });
  await sleep(1500);
  const landed = await orbAt();
  press(`move:${mid[0] + 250},${mid[1] + 150}`);
  await sleep(1000);
  const after = await orbAt();
  check("it lands where it's let go, and stays there when the pointer moves on", Math.hypot(landed[0] - mid[0], landed[1] - mid[1]) <= 3 && after[0] === landed[0] && after[1] === landed[1], { landed, after });

  // Codex's "Approve for me", with "Approve from Moonlet" on for Codex, as a chat in the Codex app went on 8 December.
  // Codex keeps its reviewer's log open while it writes to it, so Windows keeps the modified time of its opening (three
  // minutes ago here): Moonlet goes by the chat's own settings and the reviewer's lines. Its request is never held
  // (Codex hands it to its reviewer only once the hook has answered), and no card comes out.
  await js(`const p = JSON.parse(localStorage.getItem("moonlet.prefs") || "{}"); p.approve = { ...(p.approve || {}), codex: true }; localStorage.setItem("moonlet.prefs", JSON.stringify(p)); setTimeout(() => location.reload(), 50); return 1`);
  await sleep(4000);
  const C = "c7c7c7c7-0000-4000-8000-000000000007", stamp = () => new Date().toISOString();
  const day = join(CODEX, "sessions", ...new Date().toLocaleDateString("en-CA").split("-"));
  mkdirSync(day, { recursive: true });
  const chatLog = join(OUT, "codex-chat.jsonl");
  const line = (l) => JSON.stringify({ timestamp: stamp(), ...l }) + "\n";
  writeFileSync(chatLog, line({ type: "session_meta", payload: { id: C, originator: "Codex Desktop", thread_source: "user" } }) + line({ type: "turn_context", payload: { approval_policy: "on-request", approvals_reviewer: "auto_review" } }));
  const reviewer = openSync(join(day, "rollout-2026-12-08T02-27-01-d7d7d7d7-0000-4000-8000-000000000008.jsonl"), "a");
  const review = (type) => writeSync(reviewer, line({ type: "event_msg", payload: { type } }));
  writeSync(reviewer, line({ type: "session_meta", payload: { id: "d7d7d7d7-0000-4000-8000-000000000008", parent_thread_id: C, thread_source: "guardian_review" } }));
  review("task_started"); review("task_complete");
  const opened3 = (Date.now() - 180000) / 1000;
  futimesSync(reviewer, opened3, opened3);
  const codex = (name, more = {}) => spawnSync(EXE, ["hook", "codex"], { env, input: JSON.stringify({ hook_event_name: name, session_id: C, cwd: "C:\\tmp\\storefront", transcript_path: chatLog, ...more }), encoding: "utf8", timeout: 150000 });
  codex("SessionStart", { source: "startup" }); codex("UserPromptSubmit", { prompt: "Tidy the cart page" });
  await sleep(1500);
  const t0 = Date.now();
  codex("PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm run build" }, permission_mode: "default" });
  const waited = Date.now() - t0;
  await sleep(7000); review("task_started"); await sleep(3000); review("task_complete"); await sleep(10000);
  codex("PostToolUse", { tool_name: "Bash", tool_input: { command: "npm run build" } });
  await sleep(1000);
  const its = lines().filter((l) => l.includes("c7c7c7c7"));
  check(`Codex's reviewer deciding: the request isn't held (${waited} ms), no card, and Moonlet says its reviewer took it`, waited < 1500 && !its.some((l) => /needs-you|:approval/.test(l)) && its.some((l) => /reviewer took it/.test(l)), its.slice(-6));
  closeSync(reviewer);
} catch (e) {
  failed++;
  console.log("STOPPED", e.stack ?? e);
} finally {
  press("-alt");
  app.kill();
  other.kill();
  try { console.log(readFileSync(join(DIR, "logs", "chats.log"), "utf8").split("\n").filter((l) => /shortcut|panel|opened/.test(l)).join("\n")); } catch {}
  console.log("said:", said);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
