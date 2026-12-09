/**
 * Pure state transitions for the queue, batches, settings and history.
 * Each returns `{ next, result }` for Store.update; none touch Chrome APIs, so they are unit-tested directly.
 */
import {
  AUDIO_QUALITIES,
  describeOutput,
  normalizeOutput,
  parseMediaUrl,
  thumbnailFor,
  type HelperEvent,
  type OutputSettings,
} from '@tubeflow/shared';
import {
  HISTORY_LIMIT,
  ITEM_DEFAULTS,
  MAX_CONCURRENT_LIMIT,
  RUNNING_STATUSES,
  STARTABLE_STATUSES,
  type Batch,
  type HistoryEntry,
  type PersistedState,
  type QueueItem,
  type Settings,
} from '../types/models.ts';
import type { AddResult, PlaylistEntryInput } from '../types/messages.ts';

export interface Ctx {
  now: number;
  newId: () => string;
}

type Op<R> = { next: Partial<PersistedState>; result: R };

const isRunning = (i: QueueItem) => RUNNING_STATUSES.includes(i.status);

function newItem(ctx: Ctx, videoId: string, output: OutputSettings, batchId: string | null, seed?: Partial<QueueItem>): QueueItem {
  return {
    id: ctx.newId(),
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: '',
    channel: null,
    thumbnail: thumbnailFor(videoId),
    durationSec: null,
    isLive: false,
    videoHeights: null,
    hasAudio: null,
    sizeEstimates: null,
    metaSource: 'none',
    output: normalizeOutput(output, { videoHeights: null, hasAudio: null }),
    status: 'loading',
    statusMessage: null,
    progress: null,
    batchId,
    addedAt: ctx.now,
    updatedAt: ctx.now,
    attempts: 0,
    ...ITEM_DEFAULTS,
    ...seed,
  };
}

export function addUrls(s: PersistedState, urls: string[], output: OutputSettings | undefined, ctx: Ctx): Op<AddResult> {
  const queued = new Set(s.items.map((i) => i.videoId));
  const result: AddResult = { added: [], duplicates: [], invalid: [] };
  const ids: string[] = [];
  for (const u of urls) {
    const p = parseMediaUrl(u);
    if (!p.ok || p.kind !== 'video') {
      result.invalid.push(u);
      continue;
    }
    if (queued.has(p.videoId)) {
      // "duplicates" means already in the queue; a repeat within this input is just skipped
      if (!result.duplicates.includes(p.videoId)) result.duplicates.push(p.videoId);
      continue;
    }
    if (ids.includes(p.videoId)) continue;
    ids.push(p.videoId);
  }
  if (!ids.length) return { next: {}, result };

  let batches = s.batches;
  let batchId: string | null = null;
  if (ids.length > 1) {
    const batch: Batch = { id: ctx.newId(), name: `${ids.length} videos`, kind: 'urls', sourceUrl: null, createdAt: ctx.now };
    batches = [...s.batches, batch];
    batchId = batch.id;
  }
  const items = ids.map((v, n) => newItem({ ...ctx, now: ctx.now + n }, v, output ?? s.settings.defaultOutput, batchId));
  result.added = items.map((i) => i.id);
  return { next: { items: [...s.items, ...items], batches }, result };
}

export function addPlaylist(
  s: PersistedState,
  playlist: { id: string; title: string; url: string },
  entries: PlaylistEntryInput[],
  output: OutputSettings,
  ctx: Ctx,
): Op<AddResult> {
  const existing = new Set(s.items.map((i) => i.videoId));
  const result: AddResult = { added: [], duplicates: [], invalid: [] };
  const fresh: PlaylistEntryInput[] = [];
  for (const e of entries) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(e.videoId)) result.invalid.push(e.videoId);
    else if (existing.has(e.videoId)) result.duplicates.push(e.videoId);
    else {
      existing.add(e.videoId);
      fresh.push(e);
    }
  }
  if (!fresh.length) return { next: {}, result };
  const batch: Batch = { id: ctx.newId(), name: playlist.title || 'Playlist', kind: 'playlist', sourceUrl: playlist.url, createdAt: ctx.now };
  const items = fresh.map((e, n) =>
    newItem({ ...ctx, now: ctx.now + n }, e.videoId, output, batch.id, {
      title: e.title.slice(0, 300),
      durationSec: e.durationSec,
      channel: e.channel,
      metaSource: 'playlist',
    }),
  );
  result.added = items.map((i) => i.id);
  return { next: { items: [...s.items, ...items], batches: [...s.batches, batch] }, result };
}

/** Remove items (never ones being processed) and any batch left empty. */
export function removeItems(s: PersistedState, ids: string[]): Op<{ removed: number }> {
  const drop = new Set(ids);
  const items = s.items.filter((i) => !drop.has(i.id) || isRunning(i));
  const removed = s.items.length - items.length;
  if (!removed) return { next: {}, result: { removed } };
  return { next: { items, batches: pruneBatches(s.batches, items) }, result: { removed } };
}

function pruneBatches(batches: Batch[], items: QueueItem[]): Batch[] {
  const used = new Set(items.map((i) => i.batchId));
  const kept = batches.filter((b) => used.has(b.id));
  return kept.length === batches.length ? batches : kept;
}

export function setOutput(s: PersistedState, ids: string[], patch: Partial<OutputSettings>, ctx: Ctx): Op<{ updated: number }> {
  const target = new Set(ids);
  let updated = 0;
  const clean = sanitizeOutput(patch);
  const items = s.items.map((i) => {
    if (!target.has(i.id) || isRunning(i) || i.status === 'queued') return i;
    const output = normalizeOutput({ ...i.output, ...clean }, i);
    if (JSON.stringify(output) === JSON.stringify(i.output)) return i;
    updated++;
    // Partial files belong to the old format: drop the job id (and reset paused/completed items to ready).
    const reset = i.status === 'paused' || i.status === 'completed' || i.status === 'failed' || i.status === 'canceled';
    return {
      ...i,
      output,
      updatedAt: ctx.now,
      ...(i.jobId ? { jobId: null } : {}),
      ...(reset ? { status: 'ready' as const, statusMessage: null, progress: null, phase: null, bytesDone: null, bytesTotal: null, outputPath: null } : {}),
    };
  });
  return updated ? { next: { items }, result: { updated } } : { next: {}, result: { updated } };
}

/** Unavailable items re-read their metadata; failed jobs become ready to process again. */
export function retryItems(s: PersistedState, ids: string[], ctx: Ctx): Op<{ retried: number }> {
  const target = new Set(ids);
  let retried = 0;
  const items = s.items.map((i): QueueItem => {
    if (!target.has(i.id)) return i;
    if (i.status === 'unavailable') {
      retried++;
      return { ...i, status: 'loading', statusMessage: null, metaSource: i.metaSource === 'helper' ? 'oembed' : i.metaSource, attempts: i.attempts + 1, updatedAt: ctx.now };
    }
    if (i.status === 'failed' || i.status === 'canceled') {
      retried++;
      return {
        ...i,
        status: 'queued',
        statusMessage: null,
        progress: null,
        phase: null,
        queuedAt: ctx.now,
        attempts: i.attempts + 1,
        updatedAt: ctx.now,
        jobId: i.status === 'canceled' || !i.jobId ? ctx.newId() : i.jobId, // failed jobs resume their partial files
      };
    }
    return i;
  });
  return retried ? { next: { items }, result: { retried } } : { next: {}, result: { retried } };
}

export function clearFinished(s: PersistedState): Op<{ removed: number }> {
  const items = s.items.filter((i) => i.status !== 'completed' && i.status !== 'canceled');
  const removed = s.items.length - items.length;
  return removed ? { next: { items, batches: pruneBatches(s.batches, items) }, result: { removed } } : { next: {}, result: { removed } };
}

export function removeBatch(s: PersistedState, id: string, alsoItems: boolean): Op<{ removed: number }> {
  if (!s.batches.some((b) => b.id === id)) return { next: {}, result: { removed: 0 } };
  let items: QueueItem[];
  if (alsoItems) {
    items = s.items.filter((i) => i.batchId !== id || isRunning(i));
  } else {
    items = s.items.map((i) => (i.batchId === id ? { ...i, batchId: null } : i));
  }
  const keepBatch = items.some((i) => i.batchId === id); // active items keep their batch alive
  const removed = s.items.length - items.length;
  return { next: { items, batches: keepBatch ? s.batches : s.batches.filter((b) => b.id !== id) }, result: { removed } };
}

// ── settings ───────────────────────────────────────────────────────────────

const OUTPUT_TYPES = ['mp4', 'mp3', 'original'] as const;
const QUALITIES = ['360p', '480p', '720p', '1080p', 'best'] as const;

function sanitizeOutput(o: Partial<OutputSettings>): Partial<OutputSettings> {
  const r: Partial<OutputSettings> = {};
  if (o.type && (OUTPUT_TYPES as readonly string[]).includes(o.type)) r.type = o.type;
  if (o.videoQuality && (QUALITIES as readonly string[]).includes(o.videoQuality)) r.videoQuality = o.videoQuality;
  if (o.audioBitrate && AUDIO_QUALITIES.includes(o.audioBitrate)) r.audioBitrate = o.audioBitrate;
  return r;
}


export function updateSettings(s: PersistedState, patch: Partial<Settings>): Op<Settings> {
  const next: Settings = { ...s.settings };
  if (patch.defaultOutput) next.defaultOutput = { ...next.defaultOutput, ...sanitizeOutput(patch.defaultOutput) };
  if (patch.maxConcurrent !== undefined) {
    const n = Math.round(Number(patch.maxConcurrent));
    if (Number.isFinite(n)) next.maxConcurrent = Math.min(MAX_CONCURRENT_LIMIT, Math.max(1, n));
  }
  if (patch.outputDir !== undefined) {
    // The helper validates the folder for real (must be inside home or an external volume); here just shape-check it.
    const d = patch.outputDir;
    next.outputDir = typeof d === 'string' && d.startsWith('/') && d.length < 1024 && !d.includes('\0') ? d.replace(/\/+$/, '') || '/' : null;
  }
  if (patch.autoAddCurrentTab !== undefined) next.autoAddCurrentTab = Boolean(patch.autoAddCurrentTab);
  if (patch.theme && ['system', 'light', 'dark'].includes(patch.theme)) next.theme = patch.theme;
  if (patch.rightsAcknowledged !== undefined) next.rightsAcknowledged = Boolean(patch.rightsAcknowledged);
  return { next: { settings: next }, result: next };
}

export function clearHistory(s: PersistedState): Op<{ removed: number }> {
  return { next: { history: [] }, result: { removed: s.history.length } };
}

export function removeHistory(s: PersistedState, ids: string[]): Op<{ removed: number }> {
  const drop = new Set(ids);
  const history = s.history.filter((h) => !drop.has(h.id));
  return { next: { history }, result: { removed: s.history.length - history.length } };
}

// ── jobs ─────────────────────────────────────────────────────────────────────

/**
 * Queue items for download. Paused and failed items keep their job id (the helper resumes their partial
 * files); others get a fresh one. Items still loading are flagged to start once their details arrive.
 */
export function queueItems(s: PersistedState, ids: string[], ctx: Ctx): Op<{ queued: number }> {
  const target = new Set(ids);
  let queued = 0;
  let n = 0;
  const items = s.items.map((i): QueueItem => {
    if (!target.has(i.id) || !STARTABLE_STATUSES.includes(i.status)) return i;
    queued++;
    if (i.status === 'loading') return { ...i, autoStart: true, updatedAt: ctx.now };
    const keepJob = (i.status === 'paused' || i.status === 'failed') && i.jobId;
    return {
      ...i,
      status: 'queued',
      statusMessage: null,
      queuedAt: ctx.now + n++, // preserve selection order
      jobId: keepJob ? i.jobId : ctx.newId(),
      progress: i.status === 'paused' ? i.progress : null,
      phase: null,
      speed: null,
      eta: null,
      outputPath: null,
      updatedAt: ctx.now,
    };
  });
  return queued ? { next: { items }, result: { queued } } : { next: {}, result: { queued } };
}

/** Called by the metadata worker when an item finishes loading: auto-start or become ready. */
export function readyStatus(i: QueueItem, ctx: Ctx): Partial<QueueItem> {
  return i.autoStart
    ? { status: 'queued', autoStart: false, queuedAt: ctx.now, jobId: i.jobId ?? ctx.newId() }
    : { status: 'ready' };
}

export function markStarting(s: PersistedState, id: string, ctx: Ctx): Op<boolean> {
  const idx = s.items.findIndex((i) => i.id === id && i.status === 'queued');
  if (idx < 0) return { next: {}, result: false };
  const items = [...s.items];
  items[idx] = { ...items[idx]!, status: 'downloading', phase: 'downloading', statusMessage: null, speed: null, eta: null, updatedAt: ctx.now };
  return { next: { items }, result: true };
}

/** Undo markStarting when the helper couldn't take the job (it stays queued and is retried later). */
export function backToQueue(s: PersistedState, id: string, ctx: Ctx, message: string | null): Op<null> {
  const items = s.items.map((i) => (i.id === id && isRunning(i) ? { ...i, status: 'queued' as const, phase: null, statusMessage: message, updatedAt: ctx.now } : i));
  return { next: { items }, result: null };
}

export function failItem(s: PersistedState, id: string, message: string, ctx: Ctx): Op<null> {
  const item = s.items.find((i) => i.id === id);
  if (!item) return { next: {}, result: null };
  const items = s.items.map((i) => (i.id === id ? { ...i, status: 'failed' as const, statusMessage: message, phase: null, speed: null, eta: null, updatedAt: ctx.now } : i));
  return { next: { items, history: addHistory(s.history, historyEntry(item, ctx, { status: 'failed', error: message })) }, result: null };
}

/** Queued items stop waiting; running ones are paused by the helper (see JobRunner). */
export function pauseQueued(s: PersistedState, ids: string[], ctx: Ctx): Op<{ paused: number }> {
  const target = new Set(ids);
  let paused = 0;
  const items = s.items.map((i) => {
    if (!target.has(i.id) || i.status !== 'queued') return i;
    paused++;
    return { ...i, status: 'paused' as const, updatedAt: ctx.now };
  });
  return paused ? { next: { items }, result: { paused } } : { next: {}, result: { paused } };
}

/** Cancel items that aren't running. Returns the job ids whose partial files should be discarded. */
export function cancelLocal(s: PersistedState, ids: string[], ctx: Ctx): Op<{ canceled: number; discard: string[] }> {
  const target = new Set(ids);
  const discard: string[] = [];
  let canceled = 0;
  const items = s.items.map((i): QueueItem => {
    if (!target.has(i.id) || !['queued', 'paused'].includes(i.status) && !(i.status === 'loading' && i.autoStart)) return i;
    canceled++;
    if (i.status === 'loading') return { ...i, autoStart: false, updatedAt: ctx.now };
    if (i.jobId) discard.push(i.jobId);
    return { ...i, status: 'canceled', jobId: null, progress: null, phase: null, speed: null, eta: null, bytesDone: null, bytesTotal: null, statusMessage: null, updatedAt: ctx.now };
  });
  return canceled ? { next: { items }, result: { canceled, discard } } : { next: {}, result: { canceled, discard } };
}

/** Running items whose process is gone (helper stopped, extension restarted) become resumable paused items. */
export function markInterrupted(s: PersistedState, message: string, ctx: Ctx): Op<number> {
  let n = 0;
  const items = s.items.map((i) => {
    if (!isRunning(i)) return i;
    n++;
    return { ...i, status: 'paused' as const, statusMessage: message, phase: null, speed: null, eta: null, updatedAt: ctx.now };
  });
  return n ? { next: { items }, result: n } : { next: {}, result: 0 };
}

function historyEntry(i: QueueItem, ctx: Ctx, extra: Partial<HistoryEntry>): HistoryEntry {
  return {
    id: ctx.newId(),
    videoId: i.videoId,
    url: i.url,
    title: i.title || i.videoId,
    fileName: '',
    format: describeOutput(i.output, i.source),
    sizeBytes: null,
    status: 'completed',
    error: null,
    completedAt: ctx.now,
    outputPath: null,
    ...extra,
  };
}

function addHistory(history: HistoryEntry[], e: HistoryEntry): HistoryEntry[] {
  return [...history, e].slice(-HISTORY_LIMIT);
}

/** Apply one helper job event. Events for items no longer running (removed, canceled locally) are ignored. */
export function applyJobEvent(s: PersistedState, e: HelperEvent, ctx: Ctx): Op<{ finished: boolean }> {
  const idx = s.items.findIndex((i) => i.jobId === e.jobId);
  const item = s.items[idx];
  if (!item) return { next: {}, result: { finished: false } };
  const items = [...s.items];
  const put = (patch: Partial<QueueItem>) => (items[idx] = { ...item, ...patch, updatedAt: ctx.now });

  switch (e.event) {
    case 'jobProgress':
      if (!isRunning(item)) return { next: {}, result: { finished: false } };
      put({
        status: e.phase === 'converting' ? 'converting' : 'downloading',
        phase: e.phase,
        progress: e.progress,
        bytesDone: e.bytesDone ?? item.bytesDone,
        bytesTotal: e.bytesTotal ?? item.bytesTotal,
        speed: e.speed,
        eta: e.eta,
      });
      return { next: { items }, result: { finished: false } };
    case 'jobDone':
      put({ status: 'completed', progress: 1, phase: null, speed: null, eta: null, outputPath: e.path, bytesDone: e.sizeBytes, bytesTotal: e.sizeBytes, statusMessage: null });
      return {
        next: { items, history: addHistory(s.history, historyEntry(item, ctx, { fileName: e.fileName, sizeBytes: e.sizeBytes, outputPath: e.path })) },
        result: { finished: true },
      };
    case 'jobFailed':
      put({ status: 'failed', statusMessage: e.message, phase: null, speed: null, eta: null });
      return { next: { items, history: addHistory(s.history, historyEntry(item, ctx, { status: 'failed', error: e.message })) }, result: { finished: true } };
    case 'jobPaused':
      if (item.status === 'canceled') return { next: {}, result: { finished: true } };
      put({ status: 'paused', phase: null, speed: null, eta: null, statusMessage: null });
      return { next: { items }, result: { finished: true } };
    case 'jobCanceled':
      put({ status: 'canceled', jobId: null, progress: null, phase: null, speed: null, eta: null, bytesDone: null, bytesTotal: null, statusMessage: null });
      return { next: { items }, result: { finished: true } };
  }
}
