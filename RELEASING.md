# Releasing Moonlet

Moonlet updates itself from GitHub Releases. Each release carries the installers and a `latest.json` that names the version and signs each installer. Every copy of Moonlet checks that file once a day, downloads a newer version in the background, verifies its signature against the public key built into the app, and installs it when you choose Restart.

## One-time setup

1. **Make a signing key.** On your own computer, never in CI or a cloud session:

   ```powershell
   pnpm tauri signer generate -w "$env:USERPROFILE\.tauri\moonlet.key"
   ```

   Choose a password when asked. This writes the private key (`moonlet.key`) and its public half (`moonlet.key.pub`). Keep the private key and password somewhere safe: without them you can never ship another update to existing installs.

2. **Put the public key in the app.** Copy the public half into the repository, where the build picks it up:

   ```powershell
   Copy-Item "$env:USERPROFILE\.tauri\moonlet.key.pub" src-tauri\updater.pub
   ```

   Commit `src-tauri/updater.pub`, and put the same text in `src-tauri/tauri.release.conf.json` as `plugins.updater.pubkey` (the release build signs the update files against it). It's public by design. A build without it has no updater, and Settings says updates arrive with the first public release.

3. **Give the release workflow the private key.** In the repository's Settings > Secrets and variables > Actions, add:

   - `TAURI_SIGNING_PRIVATE_KEY`: the contents of `moonlet.key`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password

4. **Release from the public repository.** The updater downloads `https://github.com/apattichis/moonlet/releases/latest/download/latest.json` without signing in, and the README's download links point at the same releases. To move them, change `ENDPOINT` in `src-tauri/src/update.rs`, the endpoint in `src-tauri/tauri.conf.json`, `REPO` in `src/links.ts`, `SITE` in `src/hub/wrapped/slides.ts` and the links in the README.

5. **The repository's page.** In Settings, the description and the social preview:

   - Description: `A small orb in the corner of your screen that shows what your coding agents are doing.`
   - Social preview: `design/campaign/github-social.png` (1280 x 640)

## Signing for macOS and Windows

Until the installers are signed, macOS refuses to open the app and Windows warns before installing it.

- **macOS**, once the Apple Developer account is ready: add the secrets `APPLE_CERTIFICATE` (the Developer ID Application `.p12`, base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD` (an app-specific password) and `APPLE_TEAM_ID`, and pass them to `tauri-apps/tauri-action` as `env` in `.github/workflows/release.yml`. Tauri signs and notarizes the build with them ([Tauri's guide](https://v2.tauri.app/distribute/sign/macos/)). Then switch the README's macOS line from "coming soon" to the download.
- **Windows**: the installer works unsigned, and the README explains the warning. A code signing certificate removes it.

## Each release

1. Raise the version in `src-tauri/tauri.conf.json` and `package.json`.
2. Commit and push, then on that commit run **Mac user check** and **Mac check** (Actions > Run workflow). Every line must pass. The user check is a person's day on a Mac with the app as macOS starts it, with no permissions granted: chats opened from the orb and the shortcut, the panel's keys, a card's buttons, the orb dragged, the hub. It also runs the released app beside it, so a fix shows against what people have.
3. Then tag and push: `git tag v0.2.0` and `git push origin v0.2.0`.
4. The **Release** workflow builds Windows, macOS and Linux installers, signs them and attaches them with `latest.json` to a draft release, plus a copy of each under a name that never changes (`Moonlet-Windows-setup.exe`, `Moonlet-macOS.dmg`, `Moonlet-Linux.AppImage`, `Moonlet-Linux.deb`) for the README's download buttons.
5. Read the draft, check those four fixed names are there, write what's new, and publish it. The buttons only reach a published release. Copies of Moonlet see it within a day, or at once from Settings > About > Updates > Check now.

## What Moonlet sends

One HTTPS request for `latest.json`, then the installer itself when there's a new version. No identifiers, no usage data. Turn it off in Settings > About > Check for updates automatically.
