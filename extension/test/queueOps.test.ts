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

  it('re-reads unavailable items and re-queues failed ones', () => {
    const s0 = apply(empty(), ops.addUrls(empty(), [A, B], undefined, ctx())).s;
    s0.items = [
      { ...s0.items[0]!, status: 'unavailable', statusMessage: 'Private', metaSource: 'helper' },
      { ...s0.items[1]!, status: 'failed', progress: 0.4, jobId: 'job-f' } as QueueItem,
    ];
    const { s, r } = apply(s0, ops.retryItems(s0, s0.items.map((i) => i.id), ctx()));
    expect(r.retried).toBe(2);
    expect(s.items[0]).toMatchObject({ status: 'loading', statusMessage: null, metaSource: 'oembed', attempts: 1 });
    expect(s.items[1]).toMatchObject({ status: 'queued', progress: null, attempts: 1, jobId: 'job-f' }); // keeps partial files
  });
});

describe('settings', () => {
  it('validates and clamps', () => {
    const { r } = apply(empty(), ops.updateSettings(empty(), { maxConcurrent: 99, theme: 'neon' as never, outputDir: '/Users/me/Movies/', defaultOutput: { type: 'mp3' } as never }));
    expect(r).toMatchObject({ maxConcurrent: 5, theme: 'system', outputDir: '/Users/me/Movies', defaultOutput: { type: 'mp3', videoQuality: '1080p', audioBitrate: 192 } });
  });
  it.each([
    ['relative/path', null],
    ['~/Movies', null],
    ['/bad\0path', null],
    [null, null],
    ['/Volumes/Ext/TubeFlow', '/Volumes/Ext/TubeFlow'],
  ])('shape-checks outputDir %j → %j', (input, out) => {
    const { r } = apply(empty(), ops.updateSettings(empty(), { outputDir: input as string | null }));
    expect(r.outputDir).toBe(out);
  });
});

describe('jobs', () => {
  const withItems = (...patches: Partial<QueueItem>[]) => {
    const s = empty();
    s.items = patches.map((p, k) => ({ ...apply(empty(), ops.addUrls(empty(), [A], undefined, ctx())).s.items[0]!, id: `i${k}`, videoId: `v${k}`, ...p }));
    return s;
  };

  it('queues startable items, keeping job ids for paused and failed ones', () => {
    const s0 = withItems({ status: 'ready' }, { status: 'paused', jobId: 'jp', progress: 0.5 }, { status: 'failed', jobId: 'jf' }, { status: 'completed', jobId: 'jc' }, { status: 'downloading', jobId: 'jd' }, { status: 'loading' }, { status: 'unavailable' });
    const { s, r } = apply(s0, ops.queueItems(s0, s0.items.map((i) => i.id), ctx()));
    expect(r.queued).toBe(5);
    const [ready, paused, failed, done, running, loading, unavailable] = s.items;
    expect(ready).toMatchObject({ status: 'queued' });
    expect(ready!.jobId).toBeTruthy();
    expect(paused).toMatchObject({ status: 'queued', jobId: 'jp', progress: 0.5 });
    expect(failed).toMatchObject({ status: 'queued', jobId: 'jf', progress: null });
    expect(done!.status).toBe('queued');
    expect(done!.jobId).not.toBe('jc'); // download again → fresh job
    expect(running).toMatchObject({ status: 'downloading', jobId: 'jd' });
    expect(loading).toMatchObject({ status: 'loading', autoStart: true });
    expect(unavailable!.status).toBe('unavailable');
    expect(ready!.queuedAt).toBeLessThan(paused!.queuedAt!); // keeps selection order
  });

  it('auto-starts an item when its details arrive', () => {
    const [i] = withItems({ status: 'loading', autoStart: true }).items;
    expect(ops.readyStatus(i!, ctx())).toMatchObject({ status: 'queued', autoStart: false });
    expect(ops.readyStatus({ ...i!, autoStart: false }, ctx())).toEqual({ status: 'ready' });
  });

  it('starts, falls back to the queue, and fails', () => {
    const s0 = withItems({ status: 'queued', jobId: 'j1' });
    const started = apply(s0, ops.markStarting(s0, 'i0', ctx()));
    expect(started.r).toBe(true);
    expect(started.s.items[0]).toMatchObject({ status: 'downloading', phase: 'downloading' });
    expect(ops.markStarting(started.s, 'i0', ctx()).result).toBe(false); // not queued anymore
    const back = apply(started.s, ops.backToQueue(started.s, 'i0', ctx(), 'Helper busy'));
    expect(back.s.items[0]).toMatchObject({ status: 'queued', statusMessage: 'Helper busy' });
    const failed = apply(started.s, ops.failItem(started.s, 'i0', 'Disk full', ctx()));
    expect(failed.s.items[0]).toMatchObject({ status: 'failed', statusMessage: 'Disk full' });
    expect(failed.s.history.at(-1)).toMatchObject({ status: 'failed', error: 'Disk full', videoId: 'v0' });
  });

  it('pauses queued items and cancels queued/paused ones, discarding their partial files', () => {
    const s0 = withItems({ status: 'queued', jobId: 'jq' }, { status: 'paused', jobId: 'jp', progress: 0.3, bytesDone: 10 }, { status: 'loading', autoStart: true }, { status: 'downloading', jobId: 'jd' });
    const paused = apply(s0, ops.pauseQueued(s0, ['i0', 'i3'], ctx()));
    expect(paused.r.paused).toBe(1);
    expect(paused.s.items[0]!.status).toBe('paused');
    expect(paused.s.items[3]!.status).toBe('downloading'); // the helper pauses running jobs
    const { s, r } = apply(s0, ops.cancelLocal(s0, s0.items.map((i) => i.id), ctx()));
    expect(r).toEqual({ canceled: 3, discard: ['jq', 'jp'] });
    expect(s.items[1]).toMatchObject({ status: 'canceled', jobId: null, progress: null, bytesDone: null });
    expect(s.items[2]).toMatchObject({ status: 'loading', autoStart: false });
    expect(s.items[3]!.status).toBe('downloading');
  });

  it('turns running items into resumable paused items when the helper goes away', () => {
    const s0 = withItems({ status: 'downloading', jobId: 'j1', progress: 0.4 }, { status: 'converting', jobId: 'j2' }, { status: 'queued', jobId: 'j3' });
    const { s, r } = apply(s0, ops.markInterrupted(s0, 'Helper stopped', ctx()));
    expect(r).toBe(2);
    expect(s.items[0]).toMatchObject({ status: 'paused', statusMessage: 'Helper stopped', jobId: 'j1', progress: 0.4 });
    expect(s.items[2]!.status).toBe('queued');
  });

  it('applies progress, completion and failure events', () => {
    let s = withItems({ status: 'downloading', jobId: 'j1', title: 'Clip', output: { type: 'mp3', videoQuality: 'best', audioBitrate: 320 } });
    const ev = (e: object) => apply(s, ops.applyJobEvent(s, { jobId: 'j1', ...e } as never, ctx()));
    let step = ev({ event: 'jobProgress', phase: 'downloading', progress: 0.25, bytesDone: 100, bytesTotal: 400, speed: 50, eta: 6 });
    expect(step.s.items[0]).toMatchObject({ status: 'downloading', progress: 0.25, bytesDone: 100, bytesTotal: 400, speed: 50, eta: 6 });
    s = step.s;
    step = ev({ event: 'jobProgress', phase: 'converting', progress: 0.5, bytesDone: null, bytesTotal: null, speed: null, eta: null });
    expect(step.s.items[0]).toMatchObject({ status: 'converting', phase: 'converting', progress: 0.5, bytesDone: 100 });
    s = step.s;
    step = ev({ event: 'jobDone', path: '/Users/me/Downloads/TubeFlow/Clip.mp3', fileName: 'Clip.mp3', sizeBytes: 4000 });
    expect(step.r.finished).toBe(true);
    expect(step.s.items[0]).toMatchObject({ status: 'completed', progress: 1, outputPath: '/Users/me/Downloads/TubeFlow/Clip.mp3', bytesTotal: 4000 });
    expect(step.s.history.at(-1)).toMatchObject({ status: 'completed', title: 'Clip', fileName: 'Clip.mp3', sizeBytes: 4000, format: 'MP3 · 320 kbps' });

    s = withItems({ status: 'downloading', jobId: 'j1' });
    step = ev({ event: 'jobFailed', code: 'DOWNLOAD_FAILED', message: 'Video unavailable' });
    expect(step.s.items[0]).toMatchObject({ status: 'failed', statusMessage: 'Video unavailable', jobId: 'j1' });
    expect(step.s.history).toHaveLength(1);
  });

  it('ignores late progress and unknown jobs; a pause after a local cancel stays canceled', () => {
    const s = withItems({ status: 'paused', jobId: 'j1' }, { status: 'canceled', jobId: 'j2' });
    expect(ops.applyJobEvent(s, { event: 'jobProgress', jobId: 'j1', phase: 'downloading', progress: 0.9, bytesDone: 1, bytesTotal: 2, speed: null, eta: null }, ctx()).next).toEqual({});
    expect(ops.applyJobEvent(s, { event: 'jobDone', jobId: 'nope', path: '/x/y.mp4', fileName: 'y.mp4', sizeBytes: 1 }, ctx()).next).toEqual({});
    expect(ops.applyJobEvent(s, { event: 'jobPaused', jobId: 'j2' }, ctx()).next).toEqual({});
  });

  it('locks output changes while queued or running and resets finished items', () => {
    const s0 = withItems({ status: 'queued', jobId: 'jq' }, { status: 'completed', jobId: 'jc', outputPath: '/x/a.mp4' }, { status: 'paused', jobId: 'jp' });
    const { s, r } = apply(s0, ops.setOutput(s0, s0.items.map((i) => i.id), { type: 'mp3' }, ctx()));
    expect(r.updated).toBe(2);
    expect(s.items[0]).toMatchObject({ status: 'queued', jobId: 'jq', output: { type: 'mp4' } });
    expect(s.items[1]).toMatchObject({ status: 'ready', jobId: null, output: { type: 'mp3' } });
    expect(s.items[2]).toMatchObject({ status: 'ready', jobId: null });
  });
});
