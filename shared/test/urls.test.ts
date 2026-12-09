import { describe, expect, it } from 'vitest';
import { parseMediaUrl } from '../src/urls.ts';

describe('parseMediaUrl', () => {
  const id = 'jNQXAC9IVRw';
  const canonical = `https://www.youtube.com/watch?v=${id}`;

  it.each([
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/watch?v=${id}&t=10s&si=abc`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://music.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?si=tracking`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`,
    `www.youtube.com/watch?v=${id}`,
    `  https://www.youtube.com/watch?v=${id}&list=PL123456  `,
  ])('normalizes %s to the canonical watch URL', (input) => {
    expect(parseMediaUrl(input)).toMatchObject({ ok: true, kind: 'video', videoId: id, canonicalUrl: canonical });
  });

  it('parses playlists', () => {
    expect(parseMediaUrl('https://www.youtube.com/playlist?list=PLabcDEF_123-x')).toMatchObject({
      ok: true,
      kind: 'playlist',
      playlistId: 'PLabcDEF_123-x',
    });
  });

  it('rejects private auto-playlists', () => {
    expect(parseMediaUrl('https://www.youtube.com/playlist?list=WL')).toEqual({ ok: false, reason: 'unsupported-path' });
  });

  it.each([
    ['not a url at all', 'invalid'],
    ['ftp://youtube.com/watch?v=jNQXAC9IVRw', 'invalid'],
    ['https://www.youtube.com/watch?v=short', 'invalid'],
    ['https://evil-youtube.com/watch?v=jNQXAC9IVRw', 'unsupported-source'],
    ['https://youtube.com.evil.net/watch?v=jNQXAC9IVRw', 'unsupported-source'],
    ['https://vimeo.com/123', 'unsupported-source'],
    ['https://www.youtube.com/@somechannel', 'unsupported-path'],
  ])('rejects %s (%s)', (input, reason) => {
    expect(parseMediaUrl(input)).toEqual({ ok: false, reason });
  });
});
