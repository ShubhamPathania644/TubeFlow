/**
 * Schedules downloads: starts queued items on the helper up to the concurrency limit, applies the helper's
 * progress/completion events to storage, and recovers when the helper or the service worker goes away.
 *
 * Nothing here simulates progress: item progress only changes when the helper reports it.
 */
import type { HelperEvent } from '@tubeflow/shared';
import { RUNNING_STATUSES } from '../types/models.ts';
import type { HelperStatus } from '../types/messages.ts';
import type { HelperClient } from './helperClient.ts';
import * as ops from './queueOps.ts';
import type { Store } from './store.ts';

const ctx = () => ({ now: Date.now(), newId: () => crypto.randomUUID() });
const PROGRESS_FLUSH_MS = 300;

export const INTERRUPTED_HELPER = 'Interrupted because the desktop helper stopped. Resume to continue where it left off.';
export const INTERRUPTED_RESTART = 'Interrupted because the browser or extension restarted. Resume to continue where it left off.';

export class JobRunner {
  private pumping = false;
  private pumpAgain = false;
  /** Set by an explicit Download/Resume so a helper in the error state gets one more launch attempt. */
  private retryHelper = false;
  /** Latest progress per job, written to storage at most every PROGRESS_FLUSH_MS. */
  private progress = new Map<string, HelperEvent>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly store: Store,
    private readonly helper: HelperClient,
  ) {}

  isBusy(): boolean {
    return Boolean(this.store.peek()?.items.some((i) => RUNNING_STATUSES.includes(i.status)));
  }

  async recoverAfterRestart() {
    // A new service worker means the old native port (and the helper with it) is gone.
    await this.store.update((s) => ops.markInterrupted(s, INTERRUPTED_RESTART, ctx()));
    void this.pump();
  }

  async start(ids: string[]) {
    const r = await this.store.update((s) => ops.queueItems(s, ids, ctx()));
    if (r.queued) this.retryHelper = true;
    void this.pump();
    return r;
  }

  async pause(ids: string[]) {
    const s = await this.store.get();
    const target = new Set(ids);
    const running = s.items.filter((i) => target.has(i.id) && RUNNING_STATUSES.includes(i.status) && i.jobId);
    const { paused } = await this.store.update((st) => ops.pauseQueued(st, ids, ctx()));
    const errors: string[] = [];
    let n = paused;
    for (const i of running) {
      const r = await this.helper.call({ type: 'pauseJob', jobId: i.jobId! });
      if (r.ok) n++;
      else errors.push(`${i.title}: ${r.error.message}`);
    }
    return { paused: n, errors };
  }

  async cancel(ids: string[]) {
    const s = await this.store.get();
    const target = new Set(ids);
    const running = s.items.filter((i) => target.has(i.id) && RUNNING_STATUSES.includes(i.status) && i.jobId);
    const { canceled, discard } = await this.store.update((st) => ops.cancelLocal(st, ids, ctx()));
    const outputDir = s.settings.outputDir;
    for (const i of running) {
      const r = await this.helper.call({ type: 'cancelJob', jobId: i.jobId!, outputDir });
      if (!r.ok) {
        // Helper gone: nothing is running any more, so cancel locally.
        await this.store.update((st) => ops.applyJobEvent(st, { event: 'jobCanceled', jobId: i.jobId! }, ctx()));
      }
    }
    // Best effort: remove partial files of paused jobs (only if the helper is already up; never launch it for this).
    if (discard.length && this.helper.status.state === 'connected') {
      for (const jobId of discard) await this.helper.call({ type: 'cancelJob', jobId, outputDir });
    }
    void this.pump();
    return { canceled: canceled + running.length };
  }

  /** Discard partial files for job ids that no longer belong to any item (e.g. output format changed). */
  async discardJobs(jobIds: string[]) {
    if (!jobIds.length || this.helper.status.state !== 'connected') return;
    const { settings } = await this.store.get();
    for (const jobId of jobIds) await this.helper.call({ type: 'cancelJob', jobId, outputDir: settings.outputDir });
  }

  onHelperStatus(status: HelperStatus) {
    if (status.state === 'connected') void this.pump();
    else if (status.state === 'error' || status.state === 'disconnected') {
      this.progress.clear();
      void this.store.update((s) => ops.markInterrupted(s, INTERRUPTED_HELPER, ctx()));
    }
  }

  onEvent(e: HelperEvent) {
    if (e.event === 'jobProgress') {
      this.progress.set(e.jobId, e);
      if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.flushProgress(), PROGRESS_FLUSH_MS);
      return;
    }
    // A pause keeps its last position (flushed below while the item still counts as running);
    // other terminal events supersede buffered progress.
    if (e.event !== 'jobPaused') this.progress.delete(e.jobId);
    void this.flushProgress()
      .then(() => this.store.update((s) => ops.applyJobEvent(s, e, ctx())))
      .then(() => this.pump());
  }

  private async flushProgress() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (!this.progress.size) return;
    const batch = [...this.progress.values()];
    this.progress.clear();
    await this.store.update((s) => {
      let state = s;
      const next: Partial<typeof s> = {};
      for (const e of batch) {
        const r = ops.applyJobEvent(state, e, ctx());
        if (r.next.items) {
          state = { ...state, items: r.next.items };
          next.items = r.next.items;
        }
      }
      return { next, result: null };
    });
  }

  /** Start queued items while there are free slots. Re-entrant calls coalesce into one more pass. */
  async pump(): Promise<void> {
    if (this.pumping) {
      this.pumpAgain = true;
      return;
    }
    this.pumping = true;
    try {
      do {
        this.pumpAgain = false;
        await this.fill();
      } while (this.pumpAgain);
    } finally {
      this.pumping = false;
    }
  }

  private async fill() {
    const s = await this.store.get();
    const running = s.items.filter((i) => RUNNING_STATUSES.includes(i.status)).length;
    const slots = s.settings.maxConcurrent - running;
    const queued = s.items.filter((i) => i.status === 'queued').sort((a, b) => (a.queuedAt ?? 0) - (b.queuedAt ?? 0));
    if (!queued.length || slots <= 0) return;

    if (this.helper.status.state !== 'connected') {
      // A helper in the error state is relaunched only on a user action (Download, Resume, Connect),
      // never in a loop by itself; otherwise queued items wait and the UI says so.
      if (this.helper.status.state === 'error' && !this.retryHelper) return;
      this.retryHelper = false;
      const st = await this.helper.connect();
      if (st.state !== 'connected') return;
    }

    for (const item of queued.slice(0, slots)) {
      const started = await this.store.update((st) => ops.markStarting(st, item.id, ctx()));
      if (!started) continue; // paused/canceled/removed meanwhile
      const r = await this.helper.call({
        type: 'startJob',
        jobId: item.jobId ?? crypto.randomUUID(),
        url: item.url,
        title: item.title || `YouTube video ${item.videoId}`,
        artist: item.channel,
        durationSec: item.durationSec && item.durationSec > 0 ? item.durationSec : null,
        output: item.output,
        outputDir: s.settings.outputDir,
      });
      if (r.ok) continue;
      if (r.error.code === 'HELPER_UNAVAILABLE' || r.error.code === 'BUSY' || r.error.code === 'TIMEOUT') {
        await this.store.update((st) => ops.backToQueue(st, item.id, ctx(), null));
        return; // try again when the helper reconnects or a slot frees up
      }
      await this.store.update((st) => ops.failItem(st, item.id, r.error.message, ctx()));
    }
  }
}
