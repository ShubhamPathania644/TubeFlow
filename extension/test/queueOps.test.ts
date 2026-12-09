import { describe, expect, it } from 'vitest';
import * as ops from '../src/background/queueOps.ts';
import { DEFAULT_SETTINGS, type PersistedState, type QueueItem } from '../src/types/models.ts';

let n = 0;
const ctx = () => ({ now: 1000, newId: () => `id${++n}` });
const empty = (): PersistedState => ({ items: [], batches: [], history: [], settings: { ...DEFAULT_SETTINGS } });
const apply = <R>(s: PersistedState, op: { next: Partial<PersistedState>; result: R }) => ({ s: { ...s, ...op.next }, r: op.result });

const A = 'https://youtu.be/jNQXAC9IVRw';
const B = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

describe('addUrls', () => {
  it('adds a single video without a batch, using default output', () => {
    const { s, r } = apply(empty(), ops.addUrls(empty(), [A], undefined, ctx()));
    expect(r.added).toHaveLength(1);
    expect(s.batches).toHaveLength(0);
    expect(s.items[0]).toMatchObject({ videoId: 'jNQXAC9IVRw', status: 'loading', metaSource: 'none', batchId: null, output: DEFAULT_SETTINGS.defaultOutput });
  });

  it('groups several videos into a batch and reports duplicates and invalid input', () => {
    const first = apply(empty(), ops.addUrls(empty(), [A], undefined, ctx())).s;
    const { s, r } = apply(first, ops.addUrls(first, [A, B, B, 'https://vimeo.com/1', 'https://www.youtube.com/playlist?list=PLx1'], undefined, ctx()));
    expect(r).toMatchObject({ duplicates: ['jNQXAC9IVRw'], invalid: ['https://vimeo.com/1', 'https://www.youtube.com/playlist?list=PLx1'] });
    expect(r.added).toHaveLength(1); // only B; second B is an in-list duplicate (skipped silently)
    expect(s.batches).toHaveLength(0); // one new item → no batch
  });

  it('creates a batch for 2+ new videos', () => {
    const { s } = apply(empty(), ops.addUrls(empty(), [A, B], { type: 'mp3', videoQuality: 'best', audioBitrate: 320 }, ctx()));
    expect(s.batches).toHaveLength(1);
    expect(s.items.every((i) => i.batchId === s.batches[0]!.id && i.output.type === 'mp3')).toBe(true);
  });
});

describe('addPlaylist', () => {
  it('creates a playlist batch with seeded metadata and skips queued videos', () => {
    const first = apply(empty(), ops.addUrls(empty(), [A], undefined, ctx())).s;
    const { s, r } = apply(
      first,
      ops.addPlaylist(first, { id: 'PL1', title: 'My list', url: 'u' }, [
        { videoId: 'jNQXAC9IVRw', title: 'dup', durationSec: 1, channel: null },
        { videoId: 'dQw4w9WgXcQ', title: 'Song', durationSec: 213, channel: 'Rick' },
        { videoId: 'bad', title: 'x', durationSec: null, channel: null },
      ], DEFAULT_SETTINGS.defaultOutput, ctx()),
    );
    expect(r).toMatchObject({ duplicates: ['jNQXAC9IVRw'], invalid: ['bad'] });
    expect(s.batches[0]).toMatchObject({ name: 'My list', kind: 'playlist' });
    expect(s.items.at(-1)).toMatchObject({ title: 'Song', durationSec: 213, channel: 'Rick', metaSource: 'playlist' });
  });
});

describe('remove / batches', () => {
  const two = () => apply(empty(), ops.addUrls(empty(), [A, B], undefined, ctx())).s;

  it('never removes items that are being processed, and prunes empty batches', () => {
    const s0 = two();
    s0.items[0] = { ...s0.items[0]!, status: 'downloading' };
    const { s, r } = apply(s0, ops.removeItems(s0, s0.items.map((i) => i.id)));
    expect(r.removed).toBe(1);
    expect(s.items).toHaveLength(1);
    expect(s.batches).toHaveLength(1); // still referenced by the active item
    const { s: s2 } = apply(s, ops.removeItems({ ...s, items: [{ ...s.items[0]!, status: 'ready' }] }, [s.items[0]!.id]));
    expect(s2.batches).toHaveLength(0);
  });

  it('ungroups or deletes a batch', () => {
    const s0 = two();
    const id = s0.batches[0]!.id;
    expect(apply(s0, ops.removeBatch(s0, id, false)).s).toMatchObject({ batches: [], items: [{ batchId: null }, { batchId: null }] });
    expect(apply(s0, ops.removeBatch(s0, id, true)).s).toMatchObject({ batches: [], items: [] });
  });
});

describe('setOutput / retry', () => {
  it('clamps to what each item supports and ignores invalid values', () => {
    const s0 = apply(empty(), ops.addUrls(empty(), [A, B], undefined, ctx())).s;
    s0.items[0] = { ...s0.items[0]!, videoHeights: [240, 144], hasAudio: true, metaSource: 'helper', status: 'ready' };
    const { s, r } = apply(s0, ops.setOutput(s0, s0.items.map((i) => i.id), { videoQuality: '720p', audioBitrate: 999 as never }, ctx()));
    expect(r.updated).toBe(2);
    expect(s.items[0]!.output).toMatchObject({ videoQuality: 'best', audioBitrate: 192 });
    expect(s.items[1]!.output.videoQuality).toBe('720p');
  });

  it('re-reads unavailable items and re-readies failed ones', () => {
    const s0 = apply(empty(), ops.addUrls(empty(), [A, B], undefined, ctx())).s;
    s0.items = [
      { ...s0.items[0]!, status: 'unavailable', statusMessage: 'Private', metaSource: 'helper' },
      { ...s0.items[1]!, status: 'failed', progress: 0.4 } as QueueItem,
    ];
    const { s, r } = apply(s0, ops.retryItems(s0, s0.items.map((i) => i.id), ctx()));
    expect(r.retried).toBe(2);
    expect(s.items[0]).toMatchObject({ status: 'loading', statusMessage: null, metaSource: 'oembed', attempts: 1 });
    expect(s.items[1]).toMatchObject({ status: 'ready', progress: null, attempts: 1 });
  });
});

describe('settings', () => {
  it('validates and clamps', () => {
    const { r } = apply(empty(), ops.updateSettings(empty(), { maxConcurrent: 99, theme: 'neon' as never, subfolder: '../../etc/Tube:Flow/./x', defaultOutput: { type: 'mp3' } as never }));
    expect(r).toMatchObject({ maxConcurrent: 5, theme: 'system', subfolder: 'etc/TubeFlow/x', defaultOutput: { type: 'mp3', videoQuality: '1080p', audioBitrate: 192 } });
  });
  it.each([
    ['/Users/me/Movies', 'Users/me/Movies'],
    ['C:\\Videos\\yt', 'C/Videos/yt'],
    ['...', ''],
    ['  My Videos  ', 'My Videos'],
    ['~/x', 'x'],
  ])('sanitizes subfolder %s → %s', (input, out) => expect(ops.sanitizeSubfolder(input)).toBe(out));
});
