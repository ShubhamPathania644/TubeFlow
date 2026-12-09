/**
 * Fills in queue item metadata, in two tiers:
 *   1. YouTube oEmbed (no helper needed): title, channel. Detects removed videos.
 *   2. Helper probe via yt-dlp: duration, real stream heights, audio, size estimates, live status.
 *
 * Runs at most CONCURRENCY lookups at once, resumes after a service-worker restart (items stay
 * `loading` in storage), and re-runs tier 2 for oEmbed-only items when the helper connects.
 */
import { normalizeOutput, type ProbeResult } from '@tubeflow/shared';
import type { QueueItem } from '../types/models.ts';
import { readyStatus } from './queueOps.ts';
import type { HelperClient } from './helperClient.ts';
import type { Store } from './store.ts';

const CONCURRENCY = 3;

type OEmbed = { ok: true; title: string; channel: string | null } | { ok: false; kind: 'missing' | 'restricted' | 'network'; message: string };

export async function fetchOEmbed(videoId: string, fetchImpl: typeof fetch = fetch): Promise<OEmbed> {
  const target = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
  try {
    const res = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${target}`, { credentials: 'omit' });
    if (res.status === 400 || res.status === 404) return { ok: false, kind: 'missing', message: 'This video doesn’t exist or has been removed.' };
    if (res.status === 401 || res.status === 403) return { ok: false, kind: 'restricted', message: 'This video is private or restricts embedding.' };
    if (!res.ok) return { ok: false, kind: 'network', message: `YouTube returned HTTP ${res.status}.` };
    const j = (await res.json()) as { title?: unknown; author_name?: unknown };
    return { ok: true, title: typeof j.title === 'string' ? j.title : '', channel: typeof j.author_name === 'string' ? j.author_name : null };
  } catch {
    return { ok: false, kind: 'network', message: 'Couldn’t reach YouTube. Check your connection.' };
  }
}

/** yt-dlp errors look like "[youtube] abc123: Video unavailable. This video is private" — keep the human part. */
export function cleanProbeError(message: string): string {
  return message.replace(/^\[[^\]]+\]\s*[A-Za-z0-9_-]{11}:\s*/, '').trim() || 'The video could not be read.';
}

export class MetadataWorker {
  private inFlight = new Set<string>();
  private scheduled = false;

  constructor(
    private readonly store: Store,
    private readonly helper: HelperClient,
    /** Called when an item may have become queued (auto-start after loading). */
    private readonly onReady: () => void = () => {},
  ) {}

  /** Look for work and start as much as concurrency allows. Safe to call often. */
  kick() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      void this.fill();
    });
  }

  private helperUsable() {
    // Don't keep relaunching a helper that is missing or broken; the user reconnects explicitly.
    return this.helper.status.state !== 'error';
  }

  private async fill() {
    const { items } = await this.store.get();
    const wantsHelper = this.helperUsable();
    const candidates = items
      .filter((i) => !this.inFlight.has(i.id))
      .filter((i) => i.status === 'loading' || (wantsHelper && i.status === 'ready' && (i.metaSource !== 'helper' || !i.source) && this.helper.status.state === 'connected'))
      .sort((a, b) => a.addedAt - b.addedAt);
    for (const item of candidates) {
      if (this.inFlight.size >= CONCURRENCY) break;
      this.inFlight.add(item.id);
      void this.process(item)
        .catch((e) => console.error('[TubeFlow] metadata', item.videoId, e))
        .finally(() => {
          this.inFlight.delete(item.id);
          this.kick();
        });
    }
  }

  private patch(id: string, fn: (i: QueueItem) => QueueItem) {
    return this.store.update((s) => {
      const idx = s.items.findIndex((i) => i.id === id);
      if (idx < 0) return { next: {}, result: false }; // removed meanwhile
      const items = [...s.items];
      items[idx] = { ...fn(items[idx]!), updatedAt: Date.now() };
      return { next: { items }, result: true };
    });
  }

  private async process(item: QueueItem) {
    let current = item;

    if (current.metaSource === 'none') {
      const o = await fetchOEmbed(current.videoId);
      if (!o.ok && (o.kind === 'missing' || (o.kind === 'network' && !this.helperUsable()))) {
        await this.patch(current.id, (i) => ({ ...i, title: i.title || `YouTube video ${i.videoId}`, status: 'unavailable', statusMessage: o.message, autoStart: false }));
        return;
      }
      current = { ...current, ...(o.ok ? { title: o.title, channel: o.channel } : {}), metaSource: 'oembed' };
      const still = await this.patch(current.id, (i) => ({ ...i, title: current.title, channel: current.channel, metaSource: 'oembed' }));
      if (!still) return;
    }

    if (this.helperUsable()) {
      const r = await this.helper.call({ type: 'probe', url: current.url });
      if (r.ok) {
        const p = r.result as ProbeResult;
        if (p.kind !== 'video') return;
        await this.patch(current.id, (i) => {
          const info = { videoHeights: p.videoHeights, hasAudio: p.hasAudio };
          return {
            ...i,
            title: p.title || i.title,
            channel: p.channel ?? i.channel,
            durationSec: p.durationSec,
            isLive: p.isLive,
            videoHeights: p.videoHeights,
            hasAudio: p.hasAudio,
            sizeEstimates: p.sizeEstimates,
            source: p.source,
            metaSource: 'helper',
            output: normalizeOutput(i.output, info),
            ...(p.isLive
              ? { status: 'unavailable' as const, statusMessage: 'Live streams can’t be processed until the broadcast has ended.', autoStart: false }
              : i.status === 'loading'
                ? { ...readyStatus(i, { now: Date.now(), newId: () => crypto.randomUUID() }), statusMessage: null }
                : { statusMessage: null }),
          };
        });
        this.onReady();
        return;
      }
      if (r.error.code === 'PROCESS_FAILED' || r.error.code === 'UNSUPPORTED_SOURCE') {
        await this.patch(current.id, (i) => ({ ...i, title: i.title || `YouTube video ${i.videoId}`, status: 'unavailable', statusMessage: cleanProbeError(r.error.message), autoStart: false }));
        return;
      }
      // Helper missing, timed out or disconnected: keep the oEmbed details and let the item be used.
    }

    await this.patch(current.id, (i) => ({
      ...i,
      title: i.title || `YouTube video ${i.videoId}`,
      ...(i.status === 'loading' ? readyStatus(i, { now: Date.now(), newId: () => crypto.randomUUID() }) : {}),
    }));
    this.onReady();
  }
}
