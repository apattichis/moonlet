// Prints the build options for keys-check.mjs: the orb's window, with a debug port.
import { readFileSync } from "node:fs";
const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const windows = conf.app.windows.map((w) => ({ ...w, additionalBrowserArgs: "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=9444" }));
console.log(JSON.stringify({ app: { windows } }));
