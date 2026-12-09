# TubeFlow

A Chrome extension (Manifest V3) for queueing, downloading and converting YouTube media you are
authorized to download. Downloading and conversion run in a small local helper (Node.js + yt-dlp + FFmpeg)
that the extension talks to over Chrome Native Messaging.

> **Use responsibly.** YouTube's Terms of Service only permit downloading where YouTube or the rights holder
> allows it. TubeFlow cannot verify that you have that permission — that is your responsibility. For the
> same reason it cannot be published on the Chrome Web Store and is installed as an unpacked extension.

## Status

**Stage 1 (architecture and setup) — complete.** Working today:

- Extension ⇄ helper handshake over Native Messaging, with automatic reconnect and clear errors
  (helper not installed, wrong extension ID, crashed, version mismatch).
- Helper diagnostics: finds and versions yt-dlp, FFmpeg, ffprobe and Deno, and runs a real MP3 encode with
  live progress.
- Metadata probe of YouTube videos and playlists through yt-dlp.

Queue, batch processing, downloads, history and settings come in Stages 2–4. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Requirements

| | Version tested | Install |
|---|---|---|
| macOS (Apple Silicon or Intel) or Linux | macOS 26 | — |
| Google Chrome (or Chromium/Brave/Edge) | 158 | — |
| Node.js | 22 | `brew install node@22` |
| yt-dlp | 2026.12.06 | `brew install yt-dlp` |
| FFmpeg + ffprobe | 9.0.1 | `brew install ffmpeg` |
| Deno (yt-dlp uses it to solve YouTube player challenges) | 2.9.8 | `brew install deno` |

## Install

```sh
git clone <this repo> TubeFlow && cd TubeFlow
npm install
npm run build
```

**1. Load the extension.** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**
and choose `extension/dist`. The extension ID must be `ofmjpjneiaiolchghmakjdemfnkkeooc`.

**2. Register the desktop helper.** This is the only step that writes outside the project folder, and it
only happens when you run it:

```sh
npm run helper:install                      # Google Chrome
npm run helper:install -- --browser all     # Chrome, Chromium, Chrome for Testing, Brave, Edge
```

It writes `com.tubeflow.helper.json` to `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`
and a launcher at `desktop-helper/dist/tubeflow-host`. Chrome starts the helper only while the extension
uses it; nothing runs in the background otherwise. Remove it with `npm run helper:uninstall`.

If you move the project folder or change Node versions, run `npm run helper:install` again.

**3. Check it.** Open the TubeFlow popup → **Open dashboard** → **Run diagnostics**.

## Development

| Command | What it does |
|---|---|
| `npm run build` | Build helper (`desktop-helper/dist`) and extension (`extension/dist`) |
| `npm run dev -w extension` | Rebuild the extension on change (reload it in `chrome://extensions`) |
| `npm test` | Unit tests + helper protocol tests (spawns the real host over stdio) |
| `TUBEFLOW_NETWORK_TESTS=1 npm test` | Also probes a real YouTube video |
| `npm run typecheck` | TypeScript across all packages |
| `npm run verify:e2e` | Builds, then runs the extension in Chromium against the real helper (add `-- --no-network` to skip YouTube, `-- --headed` to watch) |

The e2e run uses a throwaway browser profile and registers the helper inside that profile only.
It needs Playwright's Chromium once: `npx playwright install chromium`.

### Layout

```
shared/          protocol schemas, constants, URL parsing (used by both sides)
extension/       MV3 extension: React + Vite + Tailwind
  src/background   service worker, HelperClient (connectNative)
  src/dashboard    full-page dashboard      src/popup   toolbar popup
  src/components   UI primitives            src/hooks, services, utils, types
desktop-helper/  native messaging host
  src/             entrypoint, framing, handlers
  processors/      yt-dlp, ffmpeg            services/  binary discovery
  scripts/         install-host (register/unregister)
scripts/         e2e verification, icon rendering
docs/            architecture and limitations
```

## Troubleshooting

| Dashboard says | Fix |
|---|---|
| *not registered with Chrome* | `npm run helper:install`, then click **Connect** |
| *registered for a different extension ID* | Make sure you loaded `extension/dist` from this checkout (the ID comes from `manifest.json`'s `key`) |
| *started but exited* / *could not read output* | See `~/Library/Logs/TubeFlow/helper.log` |
| *versions are incompatible* | `npm run build` and reload the extension |
| A tool shows as missing in diagnostics | `brew install <tool>`, or set `TUBEFLOW_BIN_DIR` |
| Probes fail with YouTube errors | `brew upgrade yt-dlp` — YouTube changes often break older versions |
