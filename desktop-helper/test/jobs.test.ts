/**
 * Real downloads through the built host (opt in: TUBEFLOW_NETWORK_TESTS=1). Files go to a temp folder.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { measurePeakDb } from '../processors/ffmpeg.ts';
import { HostClient } from './hostClient.ts';

const NET = process.env.TUBEFLOW_NETWORK_TESTS === '1';
const ZOO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const RICK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const HOT = 'https://www.youtube.com/watch?v=rwfbfF4juME'; // loudly mastered: decoded peaks above 0 dBFS

const root = realpathSync(mkdtempSync(join(tmpdir(), 'tubeflow-jobs-')));
const stateDir = join(root, 'state');
const env = (extra: Record<string, string> = {}) => ({ TUBEFLOW_EXTRA_ROOT: root, TUBEFLOW_STATE_DIR: stateDir, ...extra });
/** Media streams in `streams`, the embedded thumbnail (if any) in `cover`. */
const ffprobe = (f: string) => {
  const p = JSON.parse(execFileSync('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type,height,width,bit_rate:stream_disposition=attached_pic:format_tags=title', '-of', 'json', f], { encoding: 'utf8' }));
  return { ...p, streams: p.streams.filter((s: any) => !s.disposition.attached_pic), cover: p.streams.find((s: any) => s.disposition.attached_pic) ?? null };
};

let hosts: HostClient[] = [];
const host = (extra?: Record<string, string>) => {
  const h = new HostClient(env(extra));
  hosts.push(h);
  return h;
};
afterEach(() => {
  for (const h of hosts) h.proc.kill('SIGTERM');
  hosts = [];
});

const job = (url: string, output: object, outputDir: string, title = 'Test video') => ({
  type: 'startJob',
  jobId: randomUUID(),
  url,
  title,
  artist: 'jawed',
  durationSec: null,
  output: { type: 'mp4', videoQuality: 'best', audioBitrate: 192, ...output },
  outputDir,
});

describe('path rules', () => {
  it('refuses output folders outside home/volumes and opening non-media files', async () => {
    const h = host();
    const r1 = await h.request({ ...job(ZOO, {}, '/etc'), type: 'startJob' });
    expect(r1).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } });
    const r2 = await h.request({ type: 'openPath', path: '/etc/hosts', reveal: false });
    expect(r2).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } });
    const r3 = await h.request({ type: 'resolveOutputDir', outputDir: null });
    expect(r3.result).toMatchObject({ isDefault: true });
    expect(r3.result.path).toMatch(/\/Downloads\/TubeFlow$/);
    const r4 = await h.request({ type: 'pathsExist', paths: [root, join(root, 'nope')] });
    expect(r4.result.exists).toEqual({ [root]: true, [join(root, 'nope')]: false });
  });
});

describe.runIf(NET)('real jobs', () => {
  it('downloads MP4 (H.264/AAC) with monotonic progress and a sanitized, unique name', async () => {
    const out = join(root, 'mp4');
    const h = host();
    const j1 = job(ZOO, { type: 'mp4', videoQuality: 'best' }, out, 'Me at the zoo: test/1');
    expect((await h.request(j1)).result).toEqual({ accepted: true, resumed: false });
    const done = await h.jobEvent(j1.jobId, 'jobDone', 120_000);
    expect(done.fileName).toBe('Me at the zoo test-1.mp4');
    const progress = h.events.filter((e) => e.jobId === j1.jobId && e.event === 'jobProgress' && e.progress !== null).map((e) => e.progress);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((v, i) => i === 0 || v >= progress[i - 1])).toBe(true);
    const probe = ffprobe(done.path);
    expect(probe.streams.map((s: any) => s.codec_name).sort()).toEqual(['aac', 'h264']);
    expect(probe.cover).toMatchObject({ codec_name: 'mjpeg' }); // the video's thumbnail, as cover art
    expect(done.sizeBytes).toBe(statSync(done.path).size);
    expect(existsSync(join(out, '.tubeflow-partial'))).toBe(false); // cleaned up

    const j2 = job(ZOO, { type: 'mp4', videoQuality: 'best' }, out, 'Me at the zoo: test/1');
    await h.request(j2);
    expect((await h.jobEvent(j2.jobId, 'jobDone', 120_000)).fileName).toBe('Me at the zoo test-1 (2).mp4');
  }, 240_000);

  it('extracts MP3 at the requested bitrate with real conversion progress and ID3 tags', async () => {
    const out = join(root, 'mp3');
    const h = host();
    const j = job(ZOO, { type: 'mp3', audioBitrate: 320 }, out, 'Me at the zoo');
    await h.request(j);
    const done = await h.jobEvent(j.jobId, 'jobDone', 120_000);
    const conv = h.events.filter((e) => e.jobId === j.jobId && e.phase === 'converting').map((e) => e.progress);
    expect(conv.length).toBeGreaterThan(0);
    expect(conv.at(-1)).toBe(1);
    const p = ffprobe(done.path);
    expect(p.streams).toHaveLength(1);
    expect(p.streams[0]).toMatchObject({ codec_name: 'mp3', bit_rate: '320000' });
    expect(p.format.tags.title).toBe('Me at the zoo');
    expect(p.cover).toMatchObject({ codec_name: 'mjpeg' });
    expect(p.cover.width).toBeGreaterThan(100);
  }, 240_000);

  it('keeps MP3s below full scale when the source audio peaks above it (no clipping crackle)', async () => {
    // This track's Opus stream decodes to +1.2 dBFS peaks; copied straight into an MP3 they clip on playback.
    const out = join(root, 'hot');
    const h = host();
    const j = job(HOT, { type: 'mp3', audioBitrate: 192 }, out, 'Hot master');
    await h.request(j);
    const done = await h.jobEvent(j.jobId, 'jobDone', 180_000);
    const peak = await measurePeakDb({ input: done.path, durationSec: null });
    expect(peak).not.toBeNull();
    expect(peak!).toBeLessThan(-0.3);
  }, 240_000);

  it('saves original audio without re-encoding', async () => {
    const out = join(root, 'orig-audio');
    const h = host();
    const j = job(ZOO, { type: 'mp3', audioBitrate: 'original' }, out, 'Zoo original');
    await h.request(j);
    const done = await h.jobEvent(j.jobId, 'jobDone', 120_000);
    expect(h.events.some((e) => e.jobId === j.jobId && e.phase === 'converting')).toBe(false);
    const p = ffprobe(done.path);
    expect(p.streams).toHaveLength(1);
    const codec = p.streams[0].codec_name;
    expect(['opus', 'aac']).toContain(codec);
    expect(done.fileName).toBe(codec === 'opus' ? 'Zoo original.opus' : 'Zoo original.m4a');
    expect(p.cover).toMatchObject({ codec_name: 'mjpeg' });
  }, 240_000);

  it('pauses mid-download and resumes from the partial file', async () => {
    const out = join(root, 'pause');
    const h = host({ TUBEFLOW_TEST_RATE_LIMIT: '400K' });
    const j = job(RICK, { type: 'mp4', videoQuality: '360p' }, out, 'Rick');
    await h.request(j);
    await h.waitFor((m) => m.jobId === j.jobId && m.event === 'jobProgress' && (m.bytesDone ?? 0) > 800_000, 120_000);
    expect((await h.request({ type: 'pauseJob', jobId: j.jobId })).result).toEqual({ pausing: true });
    await h.jobEvent(j.jobId, 'jobPaused', 30_000);
    const work = join(out, '.tubeflow-partial', j.jobId);
    const parts = readdirSync(work).filter((f) => f.endsWith('.part'));
    expect(parts.length).toBe(1);
    const partSize = statSync(join(work, parts[0]!)).size;
    expect(partSize).toBeGreaterThan(800_000);

    const before = h.events.length;
    const resumed = await h.request({ ...j }); // same jobId
    expect(resumed.result).toEqual({ accepted: true, resumed: true });
    const first = await h.waitFor((m) => m.jobId === j.jobId && m.event === 'jobProgress' && h.events.indexOf(m) >= before, 60_000);
    expect(first.bytesDone).toBeGreaterThanOrEqual(partSize); // continued, didn't restart
    const done = await h.jobEvent(j.jobId, 'jobDone', 240_000);
    expect(ffprobe(done.path).streams.some((s: any) => s.height === 360)).toBe(true);
  }, 400_000);

  it('cancels a running job and removes its partial files', async () => {
    const out = join(root, 'cancel');
    const h = host({ TUBEFLOW_TEST_RATE_LIMIT: '300K' });
    const j = job(RICK, { type: 'mp4', videoQuality: '360p' }, out);
    await h.request(j);
    await h.waitFor((m) => m.jobId === j.jobId && m.event === 'jobProgress' && (m.bytesDone ?? 0) > 0, 120_000);
    expect((await h.request({ type: 'cancelJob', jobId: j.jobId, outputDir: out })).result).toEqual({ canceled: true, wasRunning: true });
    await h.jobEvent(j.jobId, 'jobCanceled', 30_000);
    expect(existsSync(join(out, '.tubeflow-partial', j.jobId))).toBe(false);
  }, 200_000);

  it('reports an unavailable video as a failed job with yt-dlp’s reason', async () => {
    const h = host();
    const j = job('https://www.youtube.com/watch?v=aaaaaaaaaaa', {}, join(root, 'fail'));
    await h.request(j);
    const f = await h.jobEvent(j.jobId, 'jobFailed', 120_000);
    expect(f.code).toBe('PROCESS_FAILED');
    expect(f.message).toMatch(/unavailable|not available|does not exist/i);
  }, 200_000);

  it('runs two jobs concurrently', async () => {
    const out = join(root, 'concurrent');
    const h = host();
    const a = job(ZOO, { type: 'mp3', audioBitrate: 128 }, out, 'A');
    const b = job(ZOO, { type: 'mp4', videoQuality: 'best' }, out, 'B');
    await Promise.all([h.request(a), h.request(b)]);
    await Promise.all([h.jobEvent(a.jobId, 'jobDone', 180_000), h.jobEvent(b.jobId, 'jobDone', 180_000)]);
    expect(readdirSync(out).sort()).toEqual(['A.mp3', 'B.mp4']);
  }, 240_000);

  it('a crashed helper’s yt-dlp is reaped when the next helper starts', async () => {
    const out = join(root, 'orphan');
    const h1 = host({ TUBEFLOW_TEST_RATE_LIMIT: '200K' });
    const j = job(RICK, { type: 'mp4', videoQuality: '360p' }, out);
    await h1.request(j);
    await h1.waitFor((m) => m.jobId === j.jobId && m.event === 'jobProgress' && (m.bytesDone ?? 0) > 0, 120_000);
    h1.proc.kill('SIGKILL'); // no cleanup possible
    await h1.exited();
    const orphans = () => execFileSync('pgrep', ['-f', `tubeflow-partial/${j.jobId}`], { encoding: 'utf8' }).trim();
    expect(orphans()).not.toBe(''); // yt-dlp survived its parent
    const h2 = host();
    await h2.request({ type: 'hello', protocolVersion: 2 });
    await new Promise((r) => setTimeout(r, 1000));
    expect(() => orphans()).toThrow(); // pgrep exits 1: nothing left
  }, 200_000);
});
