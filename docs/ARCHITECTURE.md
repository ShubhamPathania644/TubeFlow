# TubeFlow architecture

## Components

```
┌────────────────────── Chrome Extension (MV3) ───────────────────────┐
│  Popup (React)          Dashboard tab (React)                       │
│     │  chrome.runtime messages (typed, src/types/messages.ts)       │
│     └──────────────┬────────────────────┘                           │
│          Background service worker (background.js)                  │
│   ┌──────────────┬───────────────┬──────────────┬────────────────┐  │
│   │ Store+ops    │ Metadata      │ JobRunner    │ HelperClient   │  │
│   │ queueOps.ts  │ oEmbed+probe  │ jobs.ts      │ events, calls  │  │
│   └──────────────┴───────────────┴──────────────┴───────┬────────┘  │
│          chrome.storage.local (queue, history, settings)│           │
└─────────────────────────────────────────────────────────┼───────────┘
                     Chrome Native Messaging (stdio, length-prefixed JSON)
┌─────────────────────────── Desktop Helper (Node + TS) ──┼───────────┐
│  src/main.ts — framing, zod validation, dispatch                    │
│  src/handlers.ts — requests → services; job events written to stdout│
│  services/jobs.ts      — JobManager: start/pause/cancel, ≤5 jobs    │
│  processors/download.ts— yt-dlp download + machine-readable progress│
│  processors/ffmpeg.ts  — MP3 conversion with progress, self-test    │
│  processors/ytdlp.ts   — yt-dlp metadata probe                      │
│  services/paths.ts     — output folder rules, partial dirs          │
│  services/desktop.ts   — open / reveal in Finder, folder picker     │
│  services/orphans.ts   — child PID file, reap leftovers on start    │
│  services/binaries.ts  — locate + version yt-dlp/ffmpeg/ffprobe/deno│
└─────────────────────────────────────────────────────────────────────┘
```

`shared/` holds everything both sides must agree on: the protocol schemas, the host name,
the pinned extension ID, and URL parsing/allowlisting.

## What runs where

| Capability | Where | Why |
|---|---|---|
| URL validation, normalization, duplicate detection | extension (re-checked by helper) | pure logic, shared code |
| Queue, history, settings, persistence | extension (`chrome.storage.local`) | survives browser restarts |
| Basic metadata (title/thumbnail) | extension, via oEmbed | works without the helper |
| Formats, duration, size estimates, playlists | helper (`yt-dlp -J`) | YouTube has no official API for these streams |
| Downloading YouTube media | helper (yt-dlp) | signatures/throttling/PO tokens need yt-dlp + a JS runtime |
| Muxing >360p video+audio, MP3 extraction, conversion | helper (FFmpeg) | not feasible in-browser under MV3 |

## Native Messaging

- Host name `com.tubeflow.helper`; only `chrome-extension://ofmjpjneiaiolchghmakjdemfnkkeooc/` may connect.
  The ID is pinned by the public `key` in `extension/manifest.json`.
- Chrome starts the helper on `connectNative()` and closes stdin on disconnect; the helper then kills its
  children and exits. The extension closes an idle port after 5 minutes. No daemon, no open network port.
- Every message is validated on receipt (zod, `.strict()` objects). Probe URLs must pass the allowlist in
  `shared/src/urls.ts`; anything else is rejected with `UNSUPPORTED_SOURCE` before a process is spawned.
  URLs are passed to yt-dlp after `--`, so they can never be read as options.
- Host→extension messages are capped at Chrome's 1 MB limit; inbound frames above 256 KB terminate the host.
- Chrome launches hosts with a minimal `PATH`; the helper searches `/opt/homebrew/bin` and `/usr/local/bin`
  explicitly (override with `TUBEFLOW_BIN_DIR`).

### Protocol (v3)

| Request | Result |
|---|---|
| `{id, type:'hello', protocolVersion}` | helper/protocol version, platform, pid — or `PROTOCOL_MISMATCH` |
| `{id, type:'diagnostics'}` | binary status for yt-dlp/ffmpeg/ffprobe/deno + an MP3 encode self-test with real progress |
| `{id, type:'probe', url}` | normalized video metadata (heights, audio, size estimates) or playlist entries |
| `{id, type:'startJob', jobId, url, title, artist, durationSec, output, outputDir}` | `{accepted}`; progress follows as events. Reusing a paused/failed `jobId` resumes its partial files |
| `{id, type:'pauseJob', jobId}` | stops yt-dlp with SIGINT, keeps `.part` files (`NOT_PAUSABLE` while converting/merging) |
| `{id, type:'cancelJob', jobId, outputDir}` | stops the job if running and deletes its partial files |
| `{id, type:'openPath', path, reveal}` | `open` / `open -R` — only media files or folders, inside allowed roots |
| `{id, type:'pathsExist', paths}` | which History files are still on disk |
| `{id, type:'chooseFolder', current}` | macOS folder dialog (`osascript choose folder`); `null` if canceled |
| `{id, type:'resolveOutputDir', outputDir}` | absolute path, whether it's the default, exists, writable |

Events (no `id`): `jobProgress {phase: downloading|merging|converting, progress, bytesDone, bytesTotal, speed, eta}`
(at most every 250 ms, plus the last value at each phase boundary), `jobDone {path, fileName, sizeBytes}`,
`jobFailed {code, message}`, `jobPaused`, `jobCanceled`. Any value yt-dlp/FFmpeg doesn't report is `null`.

Errors: `{id, ok:false, error:{code, message}}` with codes `BAD_REQUEST`, `PROTOCOL_MISMATCH`,
`UNSUPPORTED_SOURCE`, `BINARY_MISSING`, `PROCESS_FAILED`, `TIMEOUT`, `BUSY`, `NOT_FOUND`, `INVALID_PATH`,
`NOT_PAUSABLE`, `INTERNAL`.

The extension classifies Chrome's disconnect reasons into `not-installed`, `forbidden` (wrong extension ID),
`exited`, `communication`, `protocol` and `timeout`, each with its own guidance in the UI.

## Known limitations

- **Terms of Service.** YouTube's ToS restrict downloading to cases permitted by YouTube or the rights holder.
  TubeFlow cannot verify authorization; responsibility rests with the user.
- **Chrome Web Store.** Store policy prohibits YouTube downloaders. TubeFlow is distributed unpacked.
- **Extraction breakage.** YouTube changes break yt-dlp periodically. Keep it current (`brew upgrade yt-dlp`).
  Diagnostics show the installed version.
- **Output folder.** The helper writes only inside the home folder or `/Volumes/*` (validated on every request,
  symlinks resolved), so a compromised extension page can't make it write system files.
- **Pause/resume.** Supported during the download phase only; an FFmpeg conversion or merge cannot be paused
  (cancel still works). Resume depends on YouTube still serving the same format; if it doesn't, the partial
  file is discarded and the download starts over (yt-dlp's HTTP 416 case is handled automatically).
- **Progress granularity.** yt-dlp reports per read block, so under heavy throttling updates can be ~1 s apart.
  On pause the helper measures the kept files so the shown position matches what's on disk.
- **Playlist size.** Probe results must fit in 1 MB (≈ 3–4k entries); larger playlists need paging.
- **Platforms.** Host registration is automated for macOS and Linux; Windows needs a registry key.

## Roadmap

| Stage | Scope | Status |
|---|---|---|
| 1 | Architecture, repo, protocol, helper handshake, binary verification, e2e harness | ✅ |
| 2 | Full UI and state: queue, batches, playlist import, history, settings, popup, themes, persistence, metadata | ✅ |
| 3 | Job runner: queue, concurrency, retries, helper loss → resumable, History | ✅ |
| 4 | Helper job engine: yt-dlp downloads, FFmpeg mux/convert, progress events, pause/resume/cancel | ✅ |
| 5 | Test matrix: jobs, batches, persistence, failures, helper loss, themes, MV3 checks | |

## Extension state

- **Single writer.** The service worker owns `chrome.storage.local` (`tf.items`, `tf.batches`, `tf.history`,
  `tf.settings`). `Store.update` runs mutations one at a time; pages read storage and subscribe to `onChanged`.
  All transitions are pure functions in `background/queueOps.ts` (unit-tested).
- **Item lifecycle.** `loading → ready | unavailable`, then `queued → downloading (→ merging) → converting →
  completed | failed | canceled`, with `paused`. Items that are queued or running can't be reconfigured;
  running items can't be removed.
- **Metadata.** `background/metadata.ts`: oEmbed first (title/channel, detects removed videos without the helper),
  then a helper probe (duration, heights, audio, sizes, live). Up to 3 at a time. Items left `loading` by a
  service-worker restart resume on startup; oEmbed-only items are upgraded when the helper connects. A helper in
  the error state isn't relaunched in the background; the user reconnects explicitly.
- **Options shown = options available.** `shared/src/output.ts` derives offered formats/qualities from the probed
  streams and clamps settings (1080p on a 720p video → 720p; on a 240p video → "Best available (240p)").

## Download engine

**Extension side — `background/jobs.ts` (JobRunner).**
- *Download* moves items to `queued` with a `jobId` (kept for paused/failed items so the helper resumes
  their partial files; fresh for *Download again* and canceled items). Items still loading their details are
  flagged `autoStart` and queue themselves when ready.
- `pump()` fills free slots (`settings.maxConcurrent`, 1–5) in queue order: `markStarting` → `startJob`.
  If the helper is busy, unavailable or times out, the item goes back to `queued`; other errors fail it.
  A helper in the error state is relaunched only by a user action (Download/Resume/Connect), never in a loop.
- Helper events update items through `applyJobEvent`. Progress is buffered and written to storage at most
  every 300 ms; terminal events flush first. Completion and failure add a History entry (max 500).
- If the helper disconnects or the service worker restarts, running items become `paused` with the reason
  ("Interrupted because …") and keep their `jobId`, so *Resume* continues from the partial file.
- The port isn't idled out while jobs run, and *Disconnect* is refused while downloads are active.

**Helper side — `services/jobs.ts` (JobManager) + `processors/download.ts`.**
- Work happens in `<outputDir>/.tubeflow-partial/<jobId>/`; the finished file is moved to
  `<outputDir>/<sanitized title>.<ext>` (never overwriting: `Title (2).ext`), then the work dir is removed.
  Failed jobs keep it for a retry; cancel deletes it.
- yt-dlp runs with `--newline --progress-template` and `--print before_dl/after_move` markers, parsed by
  `YtdlpProgress`, which aggregates bytes across the video and audio formats and reports `merging` while
  FFmpeg muxes them. `PYTHONUNBUFFERED=1` is required or progress arrives only at exit.
- Formats: MP4 prefers H.264 + AAC (`bv*[height<=H][vcodec^=avc1]+ba[ext=m4a]`, with fallbacks) and
  `--merge-output-format mp4`; MP3 downloads the best audio and converts with libmp3lame at the chosen CBR,
  writing title/artist tags, with progress from FFmpeg's `-progress` `out_time_us`; *original* keeps the
  source streams. Audio with quality *original* uses `-f ba/b -x` (stream copy into its natural container).
- MP3 level: a first FFmpeg pass (`astats`, reported as 0–25 % of conversion) measures the true peak; if it is
  above −1 dBFS the encode applies exactly the gain needed (`volume=…dB`). YouTube's Opus streams of loud
  masters often peak above 0 dBFS (e.g. +1.2 dB, ~23k overs in a 3-minute song), which clips on 16-bit playback.
- Probe results include `source`: the video/audio streams yt-dlp's default best selection (`requested_formats`)
  would download, with codec, size, fps, bitrate and sample rate as reported.
- Children run in their own process group; pause = SIGINT, cancel = SIGTERM → SIGKILL. Their PIDs are
  recorded on disk, and a helper that was killed has its leftover yt-dlp/FFmpeg processes stopped (and
  waited for) on next start, so a resumed job never shares `.part` files with a dying process.
