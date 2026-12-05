// Which installer each release build uploads again under a fixed name, for the README's download buttons. Used by
// release.yml; `node .github/installers.cjs <target dir> <platform>` lists them.
const WANTED = {
  "windows-latest": [["nsis", "-setup.exe", "Moonlet-Windows-setup.exe"]],
  "macos-latest": [["dmg", ".dmg", "Moonlet-macOS.dmg"]],
  "ubuntu-22.04": [["appimage", ".AppImage", "Moonlet-Linux.AppImage"], ["deb", ".deb", "Moonlet-Linux.deb"]],
};

module.exports = function installers(fs, path, target, platform) {
  // Bundles are in target/release/bundle, or target/<triple>/release/bundle for a cross build (the Mac's universal one).
  const roots = [path.join(target, "release", "bundle")];
  if (fs.existsSync(target)) for (const t of fs.readdirSync(target)) roots.push(path.join(target, t, "release", "bundle"));
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(p);
    }
  };
  for (const r of new Set(roots)) if (fs.existsSync(r)) walk(r);
  const version = JSON.parse(fs.readFileSync(path.join(target, "..", "tauri.conf.json"), "utf8")).version;
  const wanted = WANTED[platform];
  if (!wanted) throw new Error(`No installers known for ${platform}`);
  return wanted.map(([kind, ext, name]) => {
    // This version's own, should an older one still be lying in the folder.
    const hits = files.filter((f) => f.split(path.sep).includes(kind) && f.endsWith(ext) && path.basename(f).includes(`_${version}_`));
    if (hits.length !== 1) throw new Error(`Expected one ${kind} installer (${ext}), found: ${hits.join(", ") || "none"}`);
    return { file: hits[0], name };
  });
};

if (require.main === module) {
  const [target, platform] = process.argv.slice(2);
  console.log(JSON.stringify(module.exports(require("fs"), require("path"), target, platform), null, 2));
}
