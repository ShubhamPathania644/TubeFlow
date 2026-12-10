/**
 * Runs download jobs: yt-dlp download → (MP3: FFmpeg conversion) → move into the output folder.
 *
 * Work happens in <output>/.tubeflow-partial/<jobId>/ so a paused or interrupted job resumes from its
 * partial files when started again with the same jobId. Progress is pushed as events, throttled to ~4/s.
 */
import type { ChildProcess } from 'node:child_process';
import { mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { sanitizeFileName, type ErrorCode, type HelperEvent, type HelperRequest, type JobPhase } from '@tubeflow/shared';
import { embedCover, findCover, probeJpeg } from '../processors/cover.ts';
import { convertToMp3 } from '../processors/ffmpeg.ts';
import { download, type ProgressUpdate } from '../processors/download.ts';
import { signalGroup } from '../utils/exec.ts';
import { log } from '../utils/logger.ts';
import { partialDirFor, resolveOutputDir } from './paths.ts';

export const MAX_JOBS = 5;
const EMIT_INTERVAL_MS = 250;

type StartRequest = Extract<HelperRequest, { type: 'startJob' }>;

interface Job {
  id: string;
  phase: JobPhase;
  child: ChildProcess | null;
  stopping: null | 'pause' | 'cancel';
  workDir: string;
  lastEmit: number;
  pending: ProgressUpdate | null;
  /** Most recent update from the processors (emitted or not). */
  last: ProgressUpdate | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export class JobError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export class JobManager {
  private jobs = new Map<string, Job>();

  constructor(private readonly emit: (e: HelperEvent) => void) {}

  get active() {
    return this.jobs.size;
  }

  async start(req: StartRequest): Promise<{ accepted: true; resumed: boolean }> {
    if (this.jobs.has(req.jobId)) throw new JobError('BAD_REQUEST', 'This job is already running.');
    if (this.jobs.size >= MAX_JOBS) throw new JobError('BUSY', `The helper is already running ${MAX_JOBS} jobs.`);
    const outDir = await resolveOutputDir(req.outputDir, true);
    const workDir = partialDirFor(outDir, req.jobId);
    const resumed = await stat(workDir).then(() => true, () => false);
    await mkdir(workDir, { recursive: true });
    const job: Job = { id: req.jobId, phase: 'downloading', child: null, stopping: null, workDir, lastEmit: 0, pending: null, last: null, timer: null };
    this.jobs.set(job.id, job);
    log.info('job start', { jobId: job.id, output: req.output, resumed, outDir });
    void this.execute(job, req, outDir);
    return { accepted: true, resumed };
  }

  pause(jobId: string): { pausing: true } {
    const job = this.jobs.get(jobId);
    if (!job) throw new JobError('NOT_FOUND', 'That job isn’t running.');
    if (job.phase !== 'downloading') throw new JobError('NOT_PAUSABLE', job.phase === 'converting' ? 'Converting can’t be paused. Cancel it or let it finish.' : 'Merging can’t be paused. It only takes a moment.');
    job.stopping = 'pause';
    this.stopChild(job, 'SIGINT'); // yt-dlp exits cleanly and keeps .part files
    return { pausing: true };
  }

  async cancel(jobId: string, outputDir: string | null): Promise<{ canceled: true; wasRunning: boolean }> {
    const job = this.jobs.get(jobId);
    if (job) {
      job.stopping = 'cancel';
      this.stopChild(job, 'SIGTERM');
      return { canceled: true, wasRunning: true };
    }
    // Not running (paused or interrupted): just discard its partial files.
    const outDir = await resolveOutputDir(outputDir, false);
    await this.discard(partialDirFor(outDir, jobId));
    return { canceled: true, wasRunning: false };
  }

  private stopChild(job: Job, signal: NodeJS.Signals) {
    const child = job.child;
    if (!child) return;
    signalGroup(child, signal);
    // Escalate if it ignores the polite signal.
    setTimeout(() => signalGroup(child, 'SIGKILL'), 8000).unref();
  }

  private progress(job: Job, u: ProgressUpdate) {
    const phaseChanged = u.phase !== job.phase;
    job.phase = u.phase;
    job.pending = u;
    job.last = u;
    const now = Date.now();
    const flush = () => {
      job.timer = null;
      if (!job.pending || !this.jobs.has(job.id)) return;
      job.lastEmit = Date.now();
      this.emit({ event: 'jobProgress', jobId: job.id, ...job.pending });
      job.pending = null;
    };
    if (phaseChanged || now - job.lastEmit >= EMIT_INTERVAL_MS) {
      if (job.timer) clearTimeout(job.timer);
      flush();
    } else if (!job.timer) {
      job.timer = setTimeout(flush, EMIT_INTERVAL_MS - (now - job.lastEmit));
    }
  }

  /** Send any throttled update now (used at phase boundaries so the last real value isn't dropped). */
  private flush(job: Job) {
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    if (job.pending) {
      job.lastEmit = Date.now();
      this.emit({ event: 'jobProgress', jobId: job.id, ...job.pending });
      job.pending = null;
    }
  }

  /**
   * yt-dlp reports progress once per read block, so under throttling its last line can trail what's on disk
   * by a whole block. When a download pauses, measure the files actually kept and report that instead.
   */
  private async measurePaused(job: Job) {
    const last = job.last;
    if (!last || last.phase !== 'downloading' || !last.bytesTotal) return;
    let onDisk = 0;
    try {
      for (const f of await readdir(job.workDir)) {
        if (f.endsWith('.ytdl')) continue; // yt-dlp's fragment bookkeeping, not media
        onDisk += (await stat(join(job.workDir, f))).size;
      }
    } catch {
      return;
    }
    if (onDisk <= (last.bytesDone ?? 0) || onDisk > last.bytesTotal) return;
    job.pending = { ...last, bytesDone: onDisk, progress: onDisk / last.bytesTotal, speed: null, eta: null };
  }

  private async execute(job: Job, req: StartRequest, outDir: string) {
    const hooks = {
      onChild: (c: ChildProcess) => (job.child = c),
      stopping: () => job.stopping !== null,
    };
    try {
      let file = await download(req.url, req.output, job.workDir, { ...hooks, onProgress: (u) => this.progress(job, u) });
      if (job.stopping) throw new Error('stopped');
      this.flush(job);
      const cover = await findCover(job.workDir);

      if (req.output.type === 'mp3' && req.output.audioBitrate !== 'original') {
        const mp3 = join(job.workDir, 'converted.mp3');
        this.progress(job, { phase: 'converting', progress: 0, bytesDone: null, bytesTotal: null, speed: null, eta: null });
        const conv = await convertToMp3({
          input: file,
          output: mp3,
          bitrateKbps: req.output.audioBitrate,
          title: req.title,
          artist: req.artist,
          cover: cover && (await probeJpeg(cover)) ? cover : null,
          durationSec: req.durationSec,
          onChild: hooks.onChild,
          onProgress: (f) => this.progress(job, { phase: 'converting', progress: f, bytesDone: null, bytesTotal: null, speed: null, eta: null }),
        });
        log.info('mp3 level', { jobId: job.id, peakDb: conv.peakDb, gainDb: conv.gainDb });
        if (job.stopping) throw new Error('stopped');
        this.flush(job);
        file = mp3;
      } else if (cover) {
        const r = await embedCover({ file, cover, title: req.title, artist: req.artist });
        if (!r.embedded) log.warn('no cover art', { jobId: job.id, reason: r.reason });
        if (job.stopping) throw new Error('stopped');
      }
      if (req.output.type !== 'original' && !cover) log.warn('no cover art', { jobId: job.id, reason: 'YouTube returned no thumbnail' });

      const target = await uniqueTarget(outDir, sanitizeFileName(req.title), extname(file) || '.bin');
      await rename(file, target);
      const { size } = await stat(target);
      await this.discard(job.workDir);
      this.flush(job);
      log.info('job done', { jobId: job.id, target, size });
      this.emit({ event: 'jobDone', jobId: job.id, path: target, fileName: target.slice(dirname(target).length + 1), sizeBytes: size });
    } catch (e) {
      if (job.stopping === 'pause') {
        await this.measurePaused(job);
        this.flush(job); // the last real position, so "Paused at N%" is accurate
        log.info('job paused', { jobId: job.id });
        this.emit({ event: 'jobPaused', jobId: job.id });
      } else if (job.stopping === 'cancel') {
        if (job.timer) clearTimeout(job.timer);
        await this.discard(job.workDir);
        log.info('job canceled', { jobId: job.id });
        this.emit({ event: 'jobCanceled', jobId: job.id });
      } else {
        if (job.timer) clearTimeout(job.timer);
        const err = e as Error & { code?: ErrorCode };
        log.error('job failed', { jobId: job.id, code: err.code, message: err.message });
        // Partial files are kept so a retry resumes instead of starting over.
        this.emit({ event: 'jobFailed', jobId: job.id, code: err.code ?? 'INTERNAL', message: err.message });
      }
    } finally {
      this.jobs.delete(job.id);
    }
  }

  private async discard(workDir: string) {
    await rm(workDir, { recursive: true, force: true });
    // Remove the .tubeflow-partial folder too once it's empty.
    const parent = dirname(workDir);
    if ((await readdir(parent).catch(() => ['x'])).length === 0) await rmdir(parent).catch(() => {});
  }
}

/** "Title.mp4", or "Title (2).mp4" … if that name is taken. */
export async function uniqueTarget(dir: string, stem: string, ext: string): Promise<string> {
  for (let i = 1; i < 1000; i++) {
    const p = join(dir, `${stem}${i === 1 ? '' : ` (${i})`}${ext}`);
    if (!(await stat(p).then(() => true, () => false))) return p;
  }
  throw new JobError('INTERNAL', 'Couldn’t find a free file name.');
}
