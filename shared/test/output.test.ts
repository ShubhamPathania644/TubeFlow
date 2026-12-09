import { describe, expect, it } from 'vitest';
import { estimateSize, normalizeOutput, supportedQualities, supportedTypes } from '../src/output.ts';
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
