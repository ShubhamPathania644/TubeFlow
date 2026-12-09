import { describe, expect, it } from 'vitest';
import { cleanProbeError, fetchOEmbed } from '../src/background/metadata.ts';
import { overallProgress, summarize } from '../src/utils/summary.ts';
import type { QueueItem } from '../src/types/models.ts';

const res = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('fetchOEmbed', () => {
  it('reads title and channel', async () => {
    expect(await fetchOEmbed('jNQXAC9IVRw', res(200, { title: 'Me at the zoo', author_name: 'jawed' }))).toEqual({ ok: true, title: 'Me at the zoo', channel: 'jawed' });
  });
  it.each([
    [400, 'missing'],
    [404, 'missing'],
    [401, 'restricted'],
    [403, 'restricted'],
    [500, 'network'],
  ])('classifies HTTP %i as %s', async (status, kind) => {
    expect(await fetchOEmbed('x', res(status))).toMatchObject({ ok: false, kind });
  });
  it('treats a thrown fetch as a network problem', async () => {
    expect(await fetchOEmbed('x', (async () => { throw new TypeError('offline'); }) as never)).toMatchObject({ ok: false, kind: 'network' });
  });
});

describe('cleanProbeError', () => {
  it('strips the yt-dlp extractor prefix', () => {
    expect(cleanProbeError('[youtube] aaaaaaaaaaa: Video unavailable. This video is private')).toBe('Video unavailable. This video is private');
  });
});

describe('summaries', () => {
  const item = (status: QueueItem['status'], progress: number | null = null) => ({ status, progress }) as QueueItem;
  it('counts real states', () => {
    expect(summarize([item('ready'), item('completed'), item('downloading', 0.5), item('unavailable'), item('failed'), item('canceled')])).toEqual({
      total: 6, completed: 1, processing: 1, failed: 2, remaining: 2,
    });
  });
  it('reports no overall progress until something has actually started', () => {
    expect(overallProgress([item('ready'), item('loading')])).toBeNull();
    expect(overallProgress([item('completed'), item('downloading', 0.5), item('ready'), item('ready')])).toBeCloseTo(0.375);
  });
});
