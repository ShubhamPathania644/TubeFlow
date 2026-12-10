import { describe, expect, it } from 'vitest';
import { codecName, DEFAULT_OUTPUT, describeOutput, outputChoices, outputKey, parseOutputKey, describeSourceAudio, describeSourceVideo, estimateSize, normalizeOutput, supportedQualities, supportedTypes } from '../src/output.ts';
import { extractUrls, parseMediaUrl } from '../src/urls.ts';

describe('supported options', () => {
  it('offers everything while streams are unknown', () => {
    expect(supportedQualities({ videoHeights: null, hasAudio: null })).toEqual(['360p', '480p', '720p', '1080p', 'best']);
    expect(supportedTypes({ videoHeights: null, hasAudio: null })).toEqual(['mp4', 'mp3', 'original']);
  });
  it('only offers tiers the source reaches', () => {
    expect(supportedQualities({ videoHeights: [720, 480, 360, 240], hasAudio: true })).toEqual(['360p', '480p', '720p', 'best']);
    expect(supportedQualities({ videoHeights: [240, 144], hasAudio: true })).toEqual(['best']);
  });
  it('drops MP3 without audio and video types without video', () => {
    expect(supportedTypes({ videoHeights: [1080], hasAudio: false })).toEqual(['mp4', 'original']);
    expect(supportedTypes({ videoHeights: [], hasAudio: true })).toEqual(['mp3', 'original']);
  });
});

describe('normalizeOutput', () => {
  it('clamps 1080p to the highest available tier', () => {
    expect(normalizeOutput({ type: 'mp4', videoQuality: '1080p', audioBitrate: 192 }, { videoHeights: [720, 360], hasAudio: true }).videoQuality).toBe('720p');
  });
  it('falls back to best when no fixed tier fits', () => {
    expect(normalizeOutput({ type: 'mp4', videoQuality: '360p', audioBitrate: 192 }, { videoHeights: [240], hasAudio: true }).videoQuality).toBe('best');
  });
});

describe('estimateSize', () => {
  it('computes CBR MP3 size from duration', () => {
    expect(estimateSize({ type: 'mp3', videoQuality: 'best', audioBitrate: 192 }, { videoHeights: null, hasAudio: true, durationSec: 60 })).toBe(1_440_000);
  });
  it('adds audio to the chosen video stream size', () => {
    const info = { videoHeights: [720, 360], hasAudio: true, durationSec: 10, sizeEstimates: { '720': 1000, '360': 400, audio: 50 } };
    expect(estimateSize({ type: 'mp4', videoQuality: '480p', audioBitrate: 192 }, info)).toBe(450);
  });
  it('returns null rather than guessing', () => {
    expect(estimateSize({ type: 'mp4', videoQuality: '720p', audioBitrate: 192 }, { videoHeights: null, hasAudio: null, durationSec: 10 })).toBeNull();
  });
});

describe('extractUrls / playlist hints', () => {
  it('splits pasted lists and de-duplicates by canonical URL', () => {
    const r = extractUrls('https://youtu.be/jNQXAC9IVRw\nhttps://www.youtube.com/watch?v=jNQXAC9IVRw, junk  https://youtu.be/dQw4w9WgXcQ');
    expect(r.map((x) => x.parsed.ok)).toEqual([true, false, true]);
  });
  it('keeps the playlist id of a watch URL, but not for auto-mixes', () => {
    expect(parseMediaUrl('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PLabc123')).toMatchObject({ playlistId: 'PLabc123' });
    expect(parseMediaUrl('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=RDjNQXAC9IVRw')).not.toHaveProperty('playlistId');
  });
});

describe('source quality', () => {
  it('names codecs and describes the source streams', () => {
    expect(codecName('av01.0.12M.08')).toBe('AV1');
    expect(codecName('avc1.640028')).toBe('H.264');
    expect(codecName('vp09.00.51.08')).toBe('VP9');
    expect(codecName('opus')).toBe('Opus');
    expect(codecName('mp4a.40.2')).toBe('AAC');
    expect(codecName('none')).toBeNull();
    expect(describeSourceVideo({ width: 3840, height: 1660, codec: 'av01.0.12M.08', fps: 24 })).toBe('3840×1660 (4K) · AV1');
    expect(describeSourceVideo({ width: 1920, height: 1080, codec: 'vp9', fps: 60 })).toBe('1920×1080 · VP9 · 60 fps');
    expect(describeSourceAudio({ codec: 'opus', kbps: 137.172, sampleRate: 48000 })).toBe('Opus · 137 kbps · 48 kHz');
    expect(describeSourceAudio({ codec: 'mp4a.40.2', kbps: null, sampleRate: 44100 })).toBe('AAC · 44.1 kHz');
    expect(describeSourceAudio(null)).toBeNull();
  });
  it('labels and sizes original audio from what the source reports', () => {
    const o = { type: 'mp3', videoQuality: 'best', audioBitrate: 'original' } as const;
    expect(describeOutput(o, { video: null, audio: { codec: 'opus', kbps: 137, sampleRate: 48000 } })).toBe('Original audio · Opus');
    expect(describeOutput(o)).toBe('Original audio');
    expect(estimateSize(o, { videoHeights: [360], hasAudio: true, durationSec: 200, sizeEstimates: { audio: 3_382_007 } })).toBe(3_382_007);
    expect(estimateSize(o, { videoHeights: [360], hasAudio: true, durationSec: 200, sizeEstimates: {} })).toBeNull();
  });
});

describe('format menu', () => {
  it('round-trips every key', () => {
    for (const g of outputChoices()) for (const c of g.choices) expect(outputKey({ ...DEFAULT_OUTPUT, ...parseOutputKey(c.key)! })).toBe(c.key);
    expect(parseOutputKey('mp3:999')).toBeNull();
    expect(parseOutputKey('mp4:4k')).toBeNull();
    expect(parseOutputKey('wav:320')).toBeNull();
  });
  it('keys only the fields that matter for the type', () => {
    expect(outputKey({ type: 'mp3', videoQuality: '720p', audioBitrate: 320 })).toBe('mp3:320');
    expect(outputKey({ type: 'mp4', videoQuality: '720p', audioBitrate: 320 })).toBe('mp4:720p');
  });
  it('lists only what the media offers, with the real best height', () => {
    const g = outputChoices({ videoHeights: [240, 144], hasAudio: true });
    expect(g.map((x) => x.choices.map((c) => c.label))).toEqual([
      ['MP4 · Best (240p)'],
      ['MP3 · 128 kbps', 'MP3 · 192 kbps', 'MP3 · 256 kbps', 'MP3 · 320 kbps', 'Original audio (no re-encoding)'],
      ['Original · Best (240p)'],
    ]);
    expect(outputChoices({ videoHeights: [2160, 1080], hasAudio: true })[0]!.choices.at(-1)!.label).toBe('MP4 · Best (1080p)');
    expect(outputChoices({ videoHeights: [], hasAudio: true }).map((x) => x.label)).toEqual(['Audio', 'Original (source, no re-encoding)']);
  });
  it('keeps the current choice listed', () => {
    const g = outputChoices(null, { type: 'original', videoQuality: '720p', audioBitrate: 192 });
    expect(g.at(-1)!.choices.map((c) => c.key)).toEqual(['original:best', 'original:720p']);
  });
});
