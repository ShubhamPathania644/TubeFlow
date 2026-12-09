/**
 * URL parsing, normalization and source allowlisting.
 * Used by the extension (validation, duplicate detection) and re-checked by the helper
 * (the helper never trusts that the extension validated anything).
 */

export type SourceKind = 'youtube';

export type ParsedMediaUrl =
  | { ok: true; source: SourceKind; kind: 'video'; videoId: string; canonicalUrl: string; /** set when a watch URL also names a playlist */ playlistId?: string }
  | { ok: true; source: SourceKind; kind: 'playlist'; playlistId: string; canonicalUrl: string }
  | { ok: false; reason: 'invalid' | 'unsupported-source' | 'unsupported-path' };

const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
]);

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{2,64}$/;

/** Playlist IDs that are per-user/auto-generated and cannot be fetched without the user's session. */
const PRIVATE_PLAYLISTS = new Set(['WL', 'LL', 'LM']);

export function parseMediaUrl(input: string): ParsedMediaUrl {
  let url: URL;
  try {
    const trimmed = input.trim();
    url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, reason: 'invalid' };

  const host = url.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) return { ok: false, reason: 'unsupported-source' };

  const video = (id: string): ParsedMediaUrl =>
    VIDEO_ID.test(id)
      ? { ok: true, source: 'youtube', kind: 'video', videoId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` }
      : { ok: false, reason: 'invalid' };

  if (host === 'youtu.be') {
    return video(url.pathname.slice(1).split('/')[0] ?? '');
  }

  const path = url.pathname.replace(/\/+$/, '');
  const v = url.searchParams.get('v');
  const list = url.searchParams.get('list');

  if (path === '/watch' && v) {
    // A watch URL inside a playlist is the single video; the playlist is offered separately by the UI.
    const r = video(v);
    if (r.ok && list && PLAYLIST_ID.test(list) && !PRIVATE_PLAYLISTS.has(list) && !list.startsWith('RD')) return { ...r, playlistId: list };
    return r;
  }
  if (path === '/playlist' && list) {
    if (!PLAYLIST_ID.test(list) || PRIVATE_PLAYLISTS.has(list)) return { ok: false, reason: 'unsupported-path' };
    return { ok: true, source: 'youtube', kind: 'playlist', playlistId: list, canonicalUrl: `https://www.youtube.com/playlist?list=${list}` };
  }
  const m = /^\/(shorts|embed|live|v)\/([^/]+)$/.exec(path);
  if (m?.[2]) return video(m[2]);

  return { ok: false, reason: 'unsupported-path' };
}

export function isAllowedSourceUrl(input: string): boolean {
  return parseMediaUrl(input).ok;
}

export function playlistUrl(id: string): string {
  return `https://www.youtube.com/playlist?list=${id}`;
}

export function thumbnailFor(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

/**
 * Splits pasted text into candidate URLs (newlines, spaces, commas) and de-duplicates by canonical URL.
 * Returns parse results in input order.
 */
export function extractUrls(text: string): { input: string; parsed: ParsedMediaUrl }[] {
  const seen = new Set<string>();
  const out: { input: string; parsed: ParsedMediaUrl }[] = [];
  for (const token of text.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean)) {
    const parsed = parseMediaUrl(token);
    const key = parsed.ok ? parsed.canonicalUrl : token;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ input: token, parsed });
  }
  return out;
}
