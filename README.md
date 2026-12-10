# TubeFlow

A Chrome extension (Manifest V3) for queueing, downloading and converting YouTube media you are
authorized to download. Downloading and conversion run in a small local helper (Node.js + yt-dlp + FFmpeg)
that the extension talks to over Chrome Native Messaging.

> **Use responsibly.** YouTube's Terms of Service only permit downloading where YouTube or the rights holder
> allows it. TubeFlow cannot verify that you have that permission — that is your responsibility. For the
> same reason it cannot be published on the Chrome Web Store and is installed as an unpacked extension.

**Get started:** [Install on a new Mac](#install-on-a-new-mac) · [How to use](#how-to-use) ·
[Updating](#updating-later) · [Troubleshooting](#troubleshooting)

## Status

| Stage | | |
|---|---|---|
| 1 | Architecture, Native Messaging bridge, helper diagnostics | ✅ |
| 2 | Dashboard, queue, batches, playlist import, history, settings, popup, themes | ✅ |
| 3–4 | Download engine: yt-dlp downloads, FFmpeg mux/convert, real progress, pause/resume/cancel, concurrency | ✅ |
| 5 | Broader test matrix and hardening | next |

**What works today**

- Paste one or many YouTube links (or use **Paste**). Duplicates and unsupported links are caught before anything is added.
- Titles and channels load straight from YouTube. With the helper connected, each video's real qualities,
  duration and size estimates are read with yt-dlp, and only options the video actually offers are shown.
- Removed, private and live videos are marked **Unavailable** with the reason, and can be retried.
- Per-item or multi-select output settings (MP4 / MP3 / original, 360p–1080p or best, 128–320 kbps).
- Several links at once become a **batch**; playlists are imported through the helper with per-video selection.
  Batch cards show total / completed / processing / failed / remaining from real states.
- Queue and settings persist across browser restarts. Light, dark or system theme.
- **Downloads** run in the helper: MP4 (H.264 + AAC, merged by FFmpeg), MP3 (128–320 kbps CBR with title/artist
  tags), **Original audio** (the source stream copied bit-for-bit, e.g. Opus → `.opus`, AAC → `.m4a`), or
  **Original** video + audio (source codecs, usually WebM).
- **Source quality is shown** for each video once the helper has read it, e.g. *Source video 3840×1660 (4K) · AV1*,
  *Source audio Opus · 137 kbps · 48 kHz*, so you can see what "Original" gives you.
- **Clip-free MP3s.** Many loudly mastered tracks decode above full scale on YouTube; copied into an MP3, those
  samples clip on most players (heard as crackling). TubeFlow measures the true peak first and lowers the level
  only as much as needed to stay below −1 dBFS (a plain volume change, no compression). Original audio and video
  keep the source exactly as YouTube serves it. Progress, size, speed and time left come straight from yt-dlp and FFmpeg;
  when a value isn't reported (e.g. while merging) the bar is indeterminate instead of guessed.
- **Pause / Resume / Cancel.** Pause keeps the partial file and Resume continues from it. Cancel deletes it.
  If the helper or browser stops mid-download, the item becomes *Paused* with the reason and resumes the same way.
- **Concurrency.** Up to the *Simultaneous jobs* setting (1–5) run at once; the rest wait as *Queued*.
  Failed jobs can be retried (resuming their partial files); finished ones can be downloaded again.
- **Save to** any folder in your home folder or on an external drive (default `~/Downloads/TubeFlow`),
  chosen with the macOS folder picker. Names come from the video title; existing files are never overwritten
  (`Title (2).mp4`).
- **History** records every finished or failed job with file name, size and location; **Open** and
  **Show in Finder** go through the helper, and files you've moved or deleted are flagged.
- Popup: quick add, add the current YouTube tab (optionally automatically), live progress of running jobs,
  queue counts, recent downloads.

Pause is available while downloading; an MP3 conversion or the final merge (a few seconds) can be canceled
but not paused.

## Requirements

| | Version tested | Install |
|---|---|---|
| macOS (Apple Silicon or Intel) or Linux. Windows isn't supported yet. | macOS 26 | — |
| Google Chrome (or Chromium/Brave/Edge) | 158 | — |
| Homebrew | — | see [brew.sh](https://brew.sh) |
| Node.js 20 or newer | 22, 26 | `brew install node` |
| yt-dlp | 2026.12.06 | `brew install yt-dlp` |
| FFmpeg + ffprobe | 9.0.1 | `brew install ffmpeg` |
| Deno (yt-dlp uses it to solve YouTube player challenges) | 2.9.8 | `brew install deno` |

## Install on a new Mac

**1. Run one command.** Open **Terminal** (⌘-Space, type "Terminal"), paste this and press Return:

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/ShubhamPathania644/TubeFlow/main/install.sh)"
```

It installs whatever is missing (Homebrew, git, Node.js, yt-dlp, FFmpeg, Deno; tools you already have are left
alone), downloads TubeFlow into `~/TubeFlow`, builds it, and connects the desktop helper to Chrome. It may ask for
your Mac password (only when Homebrew needs installing). Read [`install.sh`](install.sh) first if you like.

**2. Add it to Chrome** (once). Go to `chrome://extensions`, turn on **Developer mode** (top right), click
**Load unpacked**, press **⌘⇧G**, paste **⌘V** (the installer put the folder path on your clipboard and opened it
in Finder), press Return and click **Select**. Pin TubeFlow from the puzzle-piece menu.

That's it — open the TubeFlow popup → **Open dashboard**. If the desktop helper ever goes missing, the dashboard
shows a **Finish setup** banner with the same command and a **Copy** button.

**3. Check it works** (one minute). In the dashboard:

1. The bottom left says **Helper connected** (green dot). Click it, then **Run diagnostics**: yt-dlp, ffmpeg,
   ffprobe and deno each show a green dot and a version, and *MP3 conversion test: passed*. If not, see
   [Troubleshooting](#troubleshooting).
2. Add one song, choose **MP3 · 320 kbps** and click **Download**. The row should go *Downloading* → *Converting* →
   *Done*.
3. Click **Show in Finder**: the file's icon is the video's thumbnail (its cover art), and pressing Space shows it
   large. No cover means the helper is an old build — see [Updating later](#updating-later).

Chrome can't install or load extensions from outside the Web Store by itself, and the Web Store doesn't allow
YouTube downloaders, so step 2 has to be done by hand. Chrome may occasionally show *"Disable developer mode
extensions"*; choose **Cancel**/**Keep** to keep TubeFlow. Windows isn't supported yet.

### Updating later

1. Run the same command again. It pulls the latest TubeFlow into `~/TubeFlow` and rebuilds both the extension and the
   desktop helper.
2. Click ↻ on TubeFlow in `chrome://extensions`. This matters: a running helper keeps using its old code until
   Chrome restarts it, and reloading the extension is what restarts it. Fixes in the helper (for example cover art
   in downloaded songs) only apply after this.

Files downloaded before an update stay as they were; select them in the queue and use **Download again** if you
want the new behaviour.

### Manual install

If you'd rather do each step yourself:

**1. Install the tools** (once per Mac):

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"   # skip if you have Homebrew
brew install git node yt-dlp ffmpeg deno
```

Homebrew prints two `eval …` lines at the end of its install; run them so `brew` works in new Terminal windows.
If you use a versioned Node such as `node@22`, make sure `node` and `npm` are on your `PATH` (Homebrew doesn't
link versioned Node automatically).

**2. Download and build TubeFlow.** Pick a permanent folder: Chrome loads the extension from it.

```sh
cd ~
git clone https://github.com/ShubhamPathania644/TubeFlow.git
cd TubeFlow
npm install
npm run build
```

(No git? Download the ZIP from the GitHub page → **Code** → **Download ZIP**, unzip it, `cd` into the folder,
and run the two `npm` commands.)

**3. Load the extension.** Open `chrome://extensions`, turn on **Developer mode** (top right), click
**Load unpacked** and choose `TubeFlow/extension/dist`. The extension ID must be `ofmjpjneiaiolchghmakjdemfnkkeooc`.
Pin it from the puzzle-piece menu. If you use several Chrome profiles, load it in each one you want it in.

**4. Register the desktop helper.** This is the only step that writes outside the project folder, and it
only happens when you run it:

```sh
npm run helper:install                      # Google Chrome (all profiles)
npm run helper:install -- --browser all     # Chrome, Chromium, Chrome for Testing, Brave, Edge
```

It writes `com.tubeflow.helper.json` to `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`
and a launcher at `desktop-helper/dist/tubeflow-host`. Chrome starts the helper only while the extension
uses it; nothing runs in the background otherwise. Remove it with `npm run helper:uninstall`.

If you move the project folder, run `npm run helper:install` again (Node upgrades through Homebrew are fine).

**5. Check it.** TubeFlow popup → **Open dashboard** → **Settings** → **Run diagnostics**. yt-dlp, FFmpeg,
ffprobe and Deno should all show as found, and the MP3 test should pass.

To update a manual install: `cd ~/TubeFlow && git pull && npm install && npm run build`, then click ↻ on TubeFlow.

## How to use

**Open TubeFlow.** Click the TubeFlow icon in Chrome's toolbar (pin it from the puzzle-piece menu) for the
quick popup, or **Open dashboard** for the full window. The dot in the corner shows whether the desktop helper
is connected (green). The first time you add something, TubeFlow asks you to confirm you're allowed to download it.

**Add videos**

- *From the video you're watching:* open the popup on a YouTube video and click **Add**.
  (Settings → *Add the current tab automatically* skips the click.)
- *By link:* paste one or more YouTube links into the box at the top of the dashboard (one per line) and press
  Return, or click **Paste**. Several links at once become a *batch* you can track together under **Batches**.
- *A whole playlist:* paste a playlist link, tick the videos you want, and click **Add N videos**.
- *Everything on the page:* on a YouTube search (e.g. *Karan Aujla*), a Mix or playlist, or a channel page, the
  popup shows **On this page** with the number of songs. Click **Add all N**, or **Show all songs** to tick just
  the ones you want and click **Add N**. On a Mix, switch between the **Playlist** and **Up next** lists. Songs
  already in the queue are left out, live streams and Shorts are skipped, and scroll the page first to include
  more results (then click ↻). The songs arrive as one batch named after the search or playlist.

**Choose the output**

- *Everything at once:* use **Format for all** above the queue, e.g. *MP4 · 1080p* or *MP3 · 320 kbps*. It changes
  every video that hasn't been downloaded yet, and links you add later use it too. Videos already queued or
  downloading keep their format. Select some rows first and the same menu reads **Format for selected** and changes
  only those.
- *One video:* use the format menu on its row. It lists only the qualities that video really has.
- *More detail:* select a video to see the panel on the right, with source quality and size.

| Format | Quality | You get | Best for |
|---|---|---|---|
| **Video** | 360p–1080p or Best | `.mp4` (H.264 + AAC) | Phones, TVs, QuickTime — plays everywhere |
| **Audio** | 128 / 192 / 256 / 320 | `.mp3` | Car stereos, music players. Choose **320** for the best sound |
| **Audio** | Original | `.opus` or `.m4a`, exactly as YouTube streams it | Archiving; VLC/IINA. Many car stereos can't play `.opus` |
| **Original** | Best (up to 4K) | Source video + audio, usually `.webm` | Highest quality; plays in VLC, IINA, Chrome |

**Cover art and tags.** MP4, MP3 and Original audio files get the video's thumbnail as cover art, plus the title and
channel as title/artist, so Finder, Music, phones and car stereos show them. Original video (WebM) can't hold cover
art, so it has none. If YouTube has no thumbnail, the file is still saved, just without a cover.

The panel also shows the *Source video* and *Source audio* YouTube offers (e.g. 3840×1660 AV1, Opus 137 kbps),
and only lists qualities the video really has. Settings → *Defaults for new items* sets what new links start with.

**Download**

- Click **Download** on a row, or select rows and use **Download** in the toolbar (**Download all** when nothing
  is selected). Each row shows real progress, size, speed and time left; MP3s then show *Converting*.
- **Pause** keeps what's downloaded so far, and **Resume** continues from there. **Cancel** stops and deletes the
  partial file. If Chrome or the helper closes mid-download, the item shows *Paused* with the reason; click **Resume**.
- Settings → *Simultaneous jobs* sets how many run at once (1–5); the rest wait as *Queued*.
- Failed items show why; **Retry** continues from the partial file where possible.

**Find your files**

- Files go to `~/Downloads/TubeFlow` (change it under Settings → **Save to** → **Choose…**), named after the
  video title. Existing files are never overwritten (`Title (2).mp3`).
- A finished row has **Show in Finder**; the panel adds **Open**. **History** lists every finished and failed
  download with **Open**, **Show in Finder** and **Downloads folder**, and notices files you've moved or deleted.

**Tips**

- For a car or USB stick: *Audio · 320*, then copy the `.mp3` files from `~/Downloads/TubeFlow`.
- Keep the downloader current — YouTube changes often break older versions: `brew upgrade yt-dlp deno`.
- Only download media you're authorized to (see the note at the top).

## Development

| Command | What it does |
|---|---|
| `npm run build` | Build helper (`desktop-helper/dist`) and extension (`extension/dist`) |
| `npm run dev -w extension` | Rebuild the extension on change (reload it in `chrome://extensions`) |
| `npm test` | Unit tests + helper protocol tests (spawns the real host over stdio) |
| `TUBEFLOW_NETWORK_TESTS=1 npm test` | Also runs real probes and downloads through the helper (MP4, MP3, pause/resume, cancel, concurrency, orphan cleanup) |
| `npm run typecheck` | TypeScript across all packages |
| `npm run verify:e2e` | Builds, then checks the Native Messaging bridge in Chromium against the real helper (`-- --no-network` skips YouTube, `-- --headed` to watch) |
| `npm run e2e:ui` | Builds, then drives the dashboard and popup end to end (adds real videos, batches, playlist import, settings, themes, helper loss) |
| `npm run e2e:page` | Builds, then opens a real YouTube search and Mix and adds their songs from the popup's **On this page** |
| `npm run e2e:downloads` | Builds, then downloads real videos through the UI: MP4, MP3 with pause/resume, cancel, concurrency, helper killed mid-download, History (files go to a temporary `.e2e-downloads/` folder) |

The e2e run uses a throwaway browser profile and registers the helper inside that profile only.
It needs Playwright's Chromium once: `npx playwright install chromium`.

### Layout

```
shared/          protocol schemas, constants, URL parsing (used by both sides)
extension/       MV3 extension: React + Vite + Tailwind
  src/background   service worker: store + queue ops, metadata, JobRunner, HelperClient (connectNative)
  src/dashboard    full-page dashboard      src/popup   toolbar popup
  src/components   UI primitives            src/hooks, services, utils, types
desktop-helper/  native messaging host
  src/             entrypoint, framing, handlers
  processors/      yt-dlp probe + download, ffmpeg conversion
  services/        job manager, output paths, binaries, Finder/folder picker, orphan cleanup
  scripts/         install-host (register/unregister)
scripts/         e2e verification, icon rendering
docs/            architecture and limitations
```

## Permissions

| Permission | Why |
|---|---|
| `nativeMessaging` | Talk to the desktop helper |
| `storage` | Queue, history and settings |
| `tabs` | Read the current tab's URL so the popup can offer to add it |
| `clipboardRead` | The **Paste** button (⌘V always works without it) |
| `activeTab` + `scripting` | **On this page**: when you click the toolbar icon on a YouTube page, read the list of videos shown there (title, channel, length). Only that tab, only after your click, and nothing is changed on the page |

No host permissions: titles come from YouTube's public oEmbed endpoint, which allows extension requests, and
**On this page** relies on the click-time `activeTab` grant instead of standing access to youtube.com.
No `downloads` permission either: the helper writes files itself, and Chrome's Downloads API can only see files
the browser downloaded, so opening and revealing files also goes through the helper.

**Outside the browser** the helper needs yt-dlp, FFmpeg/ffprobe and Deno (see Requirements), writes only to the
folder you choose (plus a hidden `.tubeflow-partial` folder there for unfinished downloads), its log in
`~/Library/Logs/TubeFlow/`, and a small list of its running child processes in
`~/Library/Application Support/TubeFlow/` so a crashed helper's leftovers can be stopped next time.
**Choose…** in Settings shows the standard macOS folder dialog. If you pick a folder macOS protects
(Desktop, Documents, iCloud Drive, external drives), macOS may ask once whether Chrome may access it,
because the helper runs as Chrome's child process.

## Troubleshooting

| Dashboard says | Fix |
|---|---|
| *not registered with Chrome* | `npm run helper:install`, then click **Connect** |
| *registered for a different extension ID* | Make sure you loaded `extension/dist` from this checkout (the ID comes from `manifest.json`'s `key`) |
| *started but exited* / *could not read output* | See `~/Library/Logs/TubeFlow/helper.log` |
| *versions are incompatible* | `npm run build` and reload the extension |
| A tool shows as missing in diagnostics | `brew install <tool>`, or set `TUBEFLOW_BIN_DIR` |
| Probes fail with YouTube errors | `brew upgrade yt-dlp` — YouTube changes often break older versions |
| Downloads fail with *Sign in to confirm you're not a bot* or *HTTP 403* | `brew upgrade yt-dlp deno`; YouTube is rate-limiting this network — wait and Retry (partial files are kept) |
| *Choose a folder inside your home folder or on an external drive* | The helper only writes there; pick another folder in Settings |
| Downloaded songs have no cover art | The helper is an old build: run the install command again and click ↻ on TubeFlow in `chrome://extensions` (see [Updating later](#updating-later)). Then **Download again**. Original video never has a cover; if one song still has none, `~/Library/Logs/TubeFlow/helper.log` has a `no cover art` line with the reason |
| Item says *Waiting for the desktop helper* | Click **Connect** in the banner above the queue (or Settings → Desktop helper) |

After updating the code, run `npm run build` and reload the extension in `chrome://extensions` (this also restarts
the helper, so its changes take effect). The helper registration doesn't need to be redone.
