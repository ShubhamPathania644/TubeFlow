# TubeFlow

A Chrome extension (Manifest V3) for queueing, downloading and converting YouTube media you are
authorized to download. Downloading and conversion run in a small local helper (Node.js + yt-dlp + FFmpeg)
that the extension talks to over Chrome Native Messaging.

> **Use responsibly.** YouTube's Terms of Service only permit downloading where YouTube or the rights holder
> allows it. TubeFlow cannot verify that you have that permission — that is your responsibility. For the
> same reason it cannot be published on the Chrome Web Store and is installed as an unpacked extension.

## Status

| Stage | | |
|---|---|---|
| 1 | Architecture, Native Messaging bridge, helper diagnostics | ✅ |
| 2 | Dashboard, queue, batches, playlist import, history, settings, popup, themes | ✅ |
| 3–4 | Download engine: yt-dlp downloads, FFmpeg conversion, real progress, pause/cancel | next |

**What works today**

- Paste one or many YouTube links (or use **Paste**). Duplicates and unsupported links are caught before anything is added.
- Titles and channels load straight from YouTube. With the helper connected, each video's real qualities,
  duration and size estimates are read with yt-dlp, and only options the video actually offers are shown.
- Removed, private and live videos are marked **Unavailable** with the reason, and can be retried.
- Per-item or multi-select output settings (MP4 / MP3 / original, 360p–1080p or best, 128–320 kbps).
- Several links at once become a **batch**; playlists are imported through the helper with per-video selection.
  Batch cards show total / completed / processing / failed / remaining from real states.
- Queue and settings persist across browser restarts. Light, dark or system theme.
- Popup: quick add, add the current YouTube tab (optionally automatically), queue counts, recent downloads.

**Not yet:** actually downloading and converting. There's no Download button until the engine exists (Stage 4),
so nothing in the UI pretends to work. History fills in once downloads run.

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
| `npm run verify:e2e` | Builds, then checks the Native Messaging bridge in Chromium against the real helper (`-- --no-network` skips YouTube, `-- --headed` to watch) |
| `npm run e2e:ui` | Builds, then drives the dashboard and popup end to end (adds real videos, batches, playlist import, settings, themes, helper loss) |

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

## Permissions

| Permission | Why |
|---|---|
| `nativeMessaging` | Talk to the desktop helper |
| `storage` | Queue, history and settings |
| `downloads`, `downloads.open` | Save files; open them and their folder from History |
| `tabs` | Read the current tab's URL so the popup can offer to add it |
| `clipboardRead` | The **Paste** button (⌘V always works without it) |

No host permissions: titles come from YouTube's public oEmbed endpoint, which allows extension requests.

## Troubleshooting

| Dashboard says | Fix |
|---|---|
| *not registered with Chrome* | `npm run helper:install`, then click **Connect** |
| *registered for a different extension ID* | Make sure you loaded `extension/dist` from this checkout (the ID comes from `manifest.json`'s `key`) |
| *started but exited* / *could not read output* | See `~/Library/Logs/TubeFlow/helper.log` |
| *versions are incompatible* | `npm run build` and reload the extension |
| A tool shows as missing in diagnostics | `brew install <tool>`, or set `TUBEFLOW_BIN_DIR` |
| Probes fail with YouTube errors | `brew upgrade yt-dlp` — YouTube changes often break older versions |
