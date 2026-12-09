# TubeFlow architecture

## Components

```
┌────────────────────── Chrome Extension (MV3) ───────────────────────┐
│  Popup (React)          Dashboard tab (React)                       │
│     │  chrome.runtime messages (typed, src/types/messages.ts)       │
│     └──────────────┬────────────────────┘                           │
│          Background service worker (background.js)                  │
│   ┌──────────────┬───────────────┬──────────────┬────────────────┐  │
│   │ Store+ops ✅ │ Metadata   ✅ │ JobRunner    │ HelperClient ✅│  │
│   │ (Stage 2)    │ oEmbed+probe  │  (Stage 4)   │  (Stage 1)     │  │
│   └──────────────┴───────────────┴──────────────┴───────┬────────┘  │
│          chrome.storage.local (queue, history, settings)│           │
└─────────────────────────────────────────────────────────┼───────────┘
                     Chrome Native Messaging (stdio, length-prefixed JSON)
┌─────────────────────────── Desktop Helper (Node + TS) ──┼───────────┐
│  src/main.ts — framing, zod validation, dispatch                    │
│  src/handlers.ts — hello · diagnostics · probe   (jobs: Stage 4)    │
│  processors/ytdlp.ts   — yt-dlp metadata (download engine: Stage 4) │
│  processors/ffmpeg.ts  — progress parser, conversion self-test      │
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

### Protocol (v1)

| Request | Result |
|---|---|
| `{id, type:'hello', protocolVersion}` | helper/protocol version, platform, pid — or `PROTOCOL_MISMATCH` |
| `{id, type:'diagnostics'}` | binary status for yt-dlp/ffmpeg/ffprobe/deno + an MP3 encode self-test with real progress |
| `{id, type:'probe', url}` | normalized video metadata (heights, audio, size estimates) or playlist entries |

Errors: `{id, ok:false, error:{code, message}}` with codes `BAD_REQUEST`, `PROTOCOL_MISMATCH`,
`UNSUPPORTED_SOURCE`, `BINARY_MISSING`, `PROCESS_FAILED`, `TIMEOUT`, `INTERNAL`.

The extension classifies Chrome's disconnect reasons into `not-installed`, `forbidden` (wrong extension ID),
`exited`, `communication`, `protocol` and `timeout`, each with its own guidance in the UI.

## Known limitations

- **Terms of Service.** YouTube's ToS restrict downloading to cases permitted by YouTube or the rights holder.
  TubeFlow cannot verify authorization; responsibility rests with the user.
- **Chrome Web Store.** Store policy prohibits YouTube downloaders. TubeFlow is distributed unpacked.
- **Extraction breakage.** YouTube changes break yt-dlp periodically. Keep it current (`brew upgrade yt-dlp`).
  Diagnostics show the installed version.
- **Download folder.** `chrome.downloads` can only write inside the browser's download directory; helper jobs
  can write anywhere the user chooses.
- **Pause/resume.** Supported during the download phase only; an FFmpeg conversion cannot be paused.
- **Playlist size.** Probe results must fit in 1 MB (≈ 3–4k entries); larger playlists need paging (Stage 4).
- **Platforms.** Host registration is automated for macOS and Linux; Windows needs a registry key.

## Roadmap

| Stage | Scope | Status |
|---|---|---|
| 1 | Architecture, repo, protocol, helper handshake, binary verification, e2e harness | ✅ |
| 2 | Full UI and state: queue, batches, playlist import, history, settings, popup, themes, persistence, metadata | ✅ |
| 3 | Job runner: concurrency, retries, chrome.downloads integration for finished files | |
| 4 | Helper job engine: yt-dlp downloads, FFmpeg mux/convert, progress events, pause/cancel | |
| 5 | Test matrix: jobs, batches, persistence, failures, helper loss, themes, MV3 checks | |

## Extension state (Stage 2)

- **Single writer.** The service worker owns `chrome.storage.local` (`tf.items`, `tf.batches`, `tf.history`,
  `tf.settings`). `Store.update` runs mutations one at a time; pages read storage and subscribe to `onChanged`.
  All transitions are pure functions in `background/queueOps.ts` (unit-tested).
- **Item lifecycle.** `loading → ready | unavailable`, then (Stage 4) `queued → downloading → converting →
  completed | failed | canceled`, with `paused`. Items being processed can't be removed or reconfigured.
- **Metadata.** `background/metadata.ts`: oEmbed first (title/channel, detects removed videos without the helper),
  then a helper probe (duration, heights, audio, sizes, live). Up to 3 at a time. Items left `loading` by a
  service-worker restart resume on startup; oEmbed-only items are upgraded when the helper connects. A helper in
  the error state isn't relaunched in the background; the user reconnects explicitly.
- **Options shown = options available.** `shared/src/output.ts` derives offered formats/qualities from the probed
  streams and clamps settings (1080p on a 720p video → 720p; on a 240p video → "Best available (240p)").
