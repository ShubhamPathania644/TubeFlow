/**
 * Media download through yt-dlp, with real progress.
 *
 * yt-dlp is told to print machine-readable lines (TFINFO/TFFMTS before download, TFPROG during, TFFILE
 * after the final move) so we never scrape its human output. Pause = SIGINT (yt-dlp leaves .part files);
 * resuming re-runs the same command in the same folder and yt-dlp continues from those files.
 */
import type { ChildProcess } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { JobPhase, OutputSettings } from '@tubeflow/shared';
import { requireBinary } from '../services/binaries.ts';
import { lastErrorLine, run } from '../utils/exec.ts';

export interface ProgressUpdate {
  phase: JobPhase;
  progress: number | null;
  bytesDone: number | null;
  bytesTotal: number | null;
  speed: number | null;
  eta: number | null;
}

/** yt-dlp format selection for each output type. Heights are upper bounds; yt-dlp picks the best stream ≤ them. */
export function formatArgs(o: OutputSettings): string[] {
  const lim = o.videoQuality === 'best' ? '' : `[height<=${parseInt(o.videoQuality, 10)}]`;
  switch (o.type) {
    case 'mp3':
      // Original audio: yt-dlp copies the source stream out of its container (Opus → .opus, AAC → .m4a), no re-encoding.
      return o.audioBitrate === 'original' ? ['-f', 'ba/b', '-x'] : ['-f', 'ba/b'];
    case 'mp4':
      // Prefer H.264 + AAC so the MP4 plays everywhere (QuickTime, iOS); fall back to any codec remuxed into MP4.
      return [
        '-f',
        `bv*${lim}[vcodec^=avc1]+ba[ext=m4a]/bv*${lim}[vcodec^=avc1]+ba/b${lim}[vcodec^=avc1]/bv*${lim}+ba/b${lim}/b`,
        '--merge-output-format',
        'mp4',
        '--remux-video',
        'mp4',
      ];
    case 'original':
      return ['-f', `bv*${lim}+ba/b${lim}/b`];
  }
}

/**
 * Save the video's thumbnail as media.jpg for cover art (see cover.ts). Not for Original video: WebM can't
 * hold a cover. A thumbnail that fails to download is only a warning in yt-dlp, never a failed download.
 */
export function thumbnailArgs(o: OutputSettings): string[] {
  return o.type === 'original' ? [] : ['--write-thumbnail', '--convert-thumbnails', 'jpg'];
}

const n = (s: string | undefined): number | null => {
  if (!s || s === 'NA' || s === 'None') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
};

/** Turns yt-dlp's TF* lines into aggregate progress across all requested formats (video + audio). */
export class YtdlpProgress {
  private ids: string[] = [];
  private totals = new Map<string, number>();
  private done = new Map<string, number>();
  private finished = new Set<string>();
  filePath: string | null = null;

  /** Returns an update to report, or null for lines that don't change progress. */
  feed(line: string): ProgressUpdate | null {
    if (line.startsWith('TFINFO ')) {
      const [id, size] = line.slice(7).split('|');
      if (!this.ids.length && id) {
        this.ids = [id];
        const s = n(size);
        if (s) this.totals.set(id, s);
      }
      return null;
    }
    if (line.startsWith('TFFMTS ')) {
      const [idsJ, sizesJ, approxJ] = line.slice(7).split('|');
      try {
        const ids = JSON.parse(idsJ ?? 'null') as string[] | null;
        if (Array.isArray(ids) && ids.length) {
          const sizes = (JSON.parse(sizesJ ?? 'null') as (number | null)[] | null) ?? [];
          const approx = (JSON.parse(approxJ ?? 'null') as (number | null)[] | null) ?? [];
          this.ids = ids.map(String);
          this.ids.forEach((id, i) => {
            const s = sizes[i] ?? approx[i];
            if (s) this.totals.set(id, s);
          });
        }
      } catch {
        /* NA for single-format downloads; TFINFO covers it */
      }
      return null;
    }
    if (line.startsWith('TFFILE ')) {
      this.filePath = line.slice(7).trim();
      return null;
    }
    if (!line.startsWith('TFPROG ')) return null;

    const [status, doneS, totalS, estS, speedS, etaS, fmt] = line.slice(7).split('|');
    const id = fmt && fmt !== 'NA' ? fmt : (this.ids[0] ?? 'single');
    if (!this.ids.includes(id)) this.ids.push(id);
    const total = n(totalS) ?? n(estS);
    if (total) this.totals.set(id, total);
    const done = n(doneS);
    if (done !== null) this.done.set(id, done);
    if (status === 'finished') {
      this.finished.add(id);
      if (done !== null) this.totals.set(id, Math.max(done, this.totals.get(id) ?? 0));
    }

    const allFinished = this.ids.every((i) => this.finished.has(i));
    const bytesDone = this.ids.reduce((a, i) => a + (this.done.get(i) ?? 0), 0);
    const knownTotals = this.ids.every((i) => (this.totals.get(i) ?? 0) > 0);
    const bytesTotal = knownTotals ? this.ids.reduce((a, i) => a + this.totals.get(i)!, 0) : null;

    if (allFinished && this.ids.length > 1) {
      return { phase: 'merging', progress: null, bytesDone, bytesTotal, speed: null, eta: null };
    }
    return {
      phase: 'downloading',
      progress: bytesTotal ? Math.min(1, bytesDone / bytesTotal) : null,
      bytesDone,
      bytesTotal,
      speed: n(speedS),
      eta: status === 'finished' ? null : n(etaS),
    };
  }
}

export class DownloadError extends Error {
  constructor(
    message: string,
    readonly code: 'PROCESS_FAILED' | 'TIMEOUT' | 'INTERNAL' = 'PROCESS_FAILED',
  ) {
    super(message);
  }
}

export interface DownloadHooks {
  onProgress: (p: ProgressUpdate) => void;
  onChild: (c: ChildProcess) => void;
  /** True once the caller has asked this download to stop (pause/cancel) — failure is then expected. */
  stopping: () => boolean;
}

export async function download(url: string, output: OutputSettings, workDir: string, hooks: DownloadHooks): Promise<string> {
  const ytdlp = await requireBinary('yt-dlp');
  const ffmpeg = await requireBinary('ffmpeg');
  const args = [
    '--ignore-config',
    '--no-playlist',
    '--newline',
    '--no-colors',
    '--no-simulate',
    '--progress',
    '--continue',
    '--no-overwrites',
    '--no-mtime',
    '--ffmpeg-location',
    ffmpeg,
    '--print', 'before_dl:TFINFO %(format_id)s|%(filesize,filesize_approx)s|%(ext)s',
    '--print', 'before_dl:TFFMTS %(requested_formats.:.format_id)j|%(requested_formats.:.filesize)j|%(requested_formats.:.filesize_approx)j',
    '--print', 'after_move:TFFILE %(filepath)s',
    '--progress-template',
    'download:TFPROG %(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.format_id)s',
    ...formatArgs(output),
    ...thumbnailArgs(output),
    // For automated tests only: throttle so pause/resume can be exercised deterministically.
    ...(process.env.TUBEFLOW_TEST_RATE_LIMIT ? ['--limit-rate', process.env.TUBEFLOW_TEST_RATE_LIMIT] : []),
    '-o',
    join(workDir, 'media.%(ext)s'),
    '--',
    url,
  ];

  const attempt = async () => {
    const parser = new YtdlpProgress();
    const r = await run(ytdlp, args, {
      timeoutMs: 6 * 60 * 60 * 1000,
      maxOutputBytes: 32 * 1024 * 1024,
      onSpawn: hooks.onChild,
      onStdoutLine: (line) => {
        const u = parser.feed(line);
        if (u) hooks.onProgress(u);
      },
    });
    return { r, parser };
  };

  let { r, parser } = await attempt();
  // A .part file that is already complete makes the server answer 416; discard partials and retry once.
  if (r.code !== 0 && !hooks.stopping() && /HTTP Error 416/.test(r.stderr)) {
    for (const f of await readdir(workDir)) if (f.endsWith('.part')) await rm(join(workDir, f), { force: true });
    ({ r, parser } = await attempt());
  }
  if (r.timedOut) throw new DownloadError('The download took too long and was stopped.', 'TIMEOUT');
  if (r.code !== 0) throw new DownloadError(lastErrorLine(r.stderr));
  if (!parser.filePath) throw new DownloadError('yt-dlp finished without reporting the downloaded file.', 'INTERNAL');
  return parser.filePath;
}
