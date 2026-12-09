/**
 * Pure state transitions for the queue, batches, settings and history.
 * Each returns `{ next, result }` for Store.update; none touch Chrome APIs, so they are unit-tested directly.
 */
import {
  AUDIO_BITRATES,
  normalizeOutput,
  parseMediaUrl,
  thumbnailFor,
  type OutputSettings,
} from '@tubeflow/shared';
import {
  ACTIVE_STATUSES,
  MAX_CONCURRENT_LIMIT,
  type Batch,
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

const isActive = (i: QueueItem) => ACTIVE_STATUSES.includes(i.status);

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
  const items = s.items.filter((i) => !drop.has(i.id) || isActive(i));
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
    if (!target.has(i.id) || isActive(i) || i.status === 'completed') return i;
    const output = normalizeOutput({ ...i.output, ...clean }, i);
    if (JSON.stringify(output) === JSON.stringify(i.output)) return i;
    updated++;
    return { ...i, output, updatedAt: ctx.now };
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
      return { ...i, status: 'ready', statusMessage: null, progress: null, attempts: i.attempts + 1, updatedAt: ctx.now };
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
    items = s.items.filter((i) => i.batchId !== id || isActive(i));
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
  if (o.audioBitrate && AUDIO_BITRATES.includes(o.audioBitrate)) r.audioBitrate = o.audioBitrate;
  return r;
}

/**
 * chrome.downloads only accepts a relative path inside the download directory.
 * Strips traversal, absolute prefixes and characters Chrome rejects in filenames.
 */
export function sanitizeSubfolder(input: string): string {
  return input
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.replace(/[<>:"|?*\u0000-\u001f~]/g, '').trim().replace(/^\.+|\.+$/g, ''))
    .filter((seg) => seg && seg !== '..' && seg !== '.')
    .join('/')
    .slice(0, 120);
}

export function updateSettings(s: PersistedState, patch: Partial<Settings>): Op<Settings> {
  const next: Settings = { ...s.settings };
  if (patch.defaultOutput) next.defaultOutput = { ...next.defaultOutput, ...sanitizeOutput(patch.defaultOutput) };
  if (patch.maxConcurrent !== undefined) {
    const n = Math.round(Number(patch.maxConcurrent));
    if (Number.isFinite(n)) next.maxConcurrent = Math.min(MAX_CONCURRENT_LIMIT, Math.max(1, n));
  }
  if (patch.subfolder !== undefined) next.subfolder = sanitizeSubfolder(String(patch.subfolder));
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
