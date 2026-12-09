import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatArgs, YtdlpProgress } from '../processors/download.ts';
import { safeGainDb } from '../processors/ffmpeg.ts';
import { uniqueTarget } from '../services/jobs.ts';

describe('YtdlpProgress', () => {
  it('aggregates video + audio into one progress, then reports merging', () => {
    const p = new YtdlpProgress();
    p.feed('TFINFO 135+140|17552966|mp4');
    p.feed('TFFMTS ["135", "140"]|[14103519, 3449447]|[14103514, 3449431]');
    const a = p.feed('TFPROG downloading|7051759|14103519|NA|2000000.5|3|135')!;
    expect(a.phase).toBe('downloading');
    expect(a.progress).toBeCloseTo(7051759 / 17552966, 5);
    expect(a.bytesTotal).toBe(17552966);
    expect(a).toMatchObject({ speed: 2000000.5, eta: 3 });
    p.feed('TFPROG finished|14103519|14103519|NA|NA|NA|135');
    const b = p.feed('TFPROG downloading|1000000|3449447|NA|NA|NA|140')!;
    expect(b.progress).toBeCloseTo(15103519 / 17552966, 5); // never goes backwards between files
    const c = p.feed('TFPROG finished|3449447|3449447|NA|NA|NA|140')!;
    expect(c).toMatchObject({ phase: 'merging', progress: null });
    expect(p.feed('TFFILE /x/media.mp4')).toBeNull();
    expect(p.filePath).toBe('/x/media.mp4');
  });

  it('handles single-format downloads (requested_formats is NA)', () => {
    const p = new YtdlpProgress();
    p.feed('TFINFO 18|635110|mp4');
    p.feed('TFFMTS NA|NA|NA');
    expect(p.feed('TFPROG downloading|314555|629172|NA|NA|NA|18')!.progress).toBeCloseTo(0.5, 3);
    expect(p.feed('TFPROG finished|629172|629172|NA|NA|NA|18')).toMatchObject({ phase: 'downloading', progress: 1, eta: null });
  });

  it('reports null progress (not a guess) when no total is known', () => {
    const p = new YtdlpProgress();
    p.feed('TFINFO 251|NA|webm');
    expect(p.feed('TFPROG downloading|1000|NA|NA|500|NA|251')).toMatchObject({ progress: null, bytesDone: 1000, bytesTotal: null });
  });

  it('ignores unrelated output', () => {
    expect(new YtdlpProgress().feed('[youtube] Extracting URL')).toBeNull();
  });
});

describe('formatArgs', () => {
  it('prefers H.264/AAC for MP4 and caps height', () => {
    const a = formatArgs({ type: 'mp4', videoQuality: '720p', audioBitrate: 192 });
    expect(a[1]).toMatch(/^bv\*\[height<=720\]\[vcodec\^=avc1\]\+ba\[ext=m4a\]/);
    expect(a).toContain('--merge-output-format');
  });
  it('uses best audio for MP3 and no cap for best original', () => {
    expect(formatArgs({ type: 'mp3', videoQuality: '1080p', audioBitrate: 320 })).toEqual(['-f', 'ba/b']);
    expect(formatArgs({ type: 'original', videoQuality: 'best', audioBitrate: 192 })).toEqual(['-f', 'bv*+ba/b/b']);
  });
});

describe('uniqueTarget', () => {
  it('appends (2), (3) when names are taken', async () => {
    const d = mkdtempSync(join(tmpdir(), 'tf-'));
    expect(await uniqueTarget(d, 'Song', '.mp3')).toBe(join(d, 'Song.mp3'));
    writeFileSync(join(d, 'Song.mp3'), '');
    writeFileSync(join(d, 'Song (2).mp3'), '');
    expect(await uniqueTarget(d, 'Song', '.mp3')).toBe(join(d, 'Song (3).mp3'));
  });
});

describe('audio output', () => {
  it('copies the source stream for original audio, converts otherwise', () => {
    expect(formatArgs({ type: 'mp3', videoQuality: 'best', audioBitrate: 'original' })).toEqual(['-f', 'ba/b', '-x']);
    expect(formatArgs({ type: 'mp3', videoQuality: 'best', audioBitrate: 320 })).toEqual(['-f', 'ba/b']);
  });
  it('turns MP3s down only as far as needed to stay below the ceiling', () => {
    expect(safeGainDb(1.164)).toBe(-2.16);
    expect(safeGainDb(-0.4)).toBe(-0.6);
    expect(safeGainDb(-1)).toBe(0);
    expect(safeGainDb(-6)).toBe(0);
    expect(safeGainDb(null)).toBe(0);
    expect(safeGainDb(-Infinity)).toBe(0);
  });
});
