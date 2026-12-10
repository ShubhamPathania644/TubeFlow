/**
 * "On this page": lists the videos a YouTube tab is showing (search results, the playlist/Mix panel,
 * Up next, channel or playlist pages) so they can be queued in one go.
 *
 * Runs in the tab via chrome.scripting with the `activeTab` grant Chrome gives when the user clicks
 * the toolbar icon, so TubeFlow never needs standing access to youtube.com.
 */

export interface PageVideo {
  videoId: string;
  title: string;
  channel: string | null;
  durationSec: number;
}

export type PageSectionKind = 'playlist' | 'search' | 'related' | 'page';

export interface PageSection {
  kind: PageSectionKind;
  title: string;
  url: string;
  items: PageVideo[];
}

export const MAX_SECTION_ITEMS = 500;

/**
 * Executed inside the YouTube page. Must be fully self-contained (no imports or outer variables).
 * Only items with a real duration badge are returned, which skips Mix/playlist cards, live streams and
 * Shorts shelves. Only the visible page is read (YouTube keeps previous pages in the DOM, hidden).
 */
export function scanYouTubePage(): PageSection[] {
  const ID = /^[A-Za-z0-9_-]{11}$/;
  const LIMIT = 500;
  const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const visible = (el: Element) =>
    typeof (el as HTMLElement).checkVisibility === 'function' ? (el as HTMLElement).checkVisibility() : (el as HTMLElement).offsetParent !== null;
  const seconds = (t: string): number | null => {
    if (!/^\d{1,2}(:\d{2}){1,2}$/.test(t)) return null;
    return t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
  };

  const readItem = (el: Element) => {
    const a = el.querySelector('a[href*="/watch?v="]');
    if (!a) return null;
    let id: string | null = null;
    try {
      id = new URL(a.getAttribute('href') ?? '', location.origin).searchParams.get('v');
    } catch {
      return null;
    }
    if (!id || !ID.test(id)) return null;
    let durationSec: number | null = null;
    for (const b of el.querySelectorAll('.ytBadgeShapeText, .yt-badge-shape__text, badge-shape, ytd-thumbnail-overlay-time-status-renderer #text, #time-status #text')) {
      durationSec = seconds(text(b));
      if (durationSec !== null) break;
    }
    if (durationSec === null) return null; // a Mix/playlist card, live stream or something else that isn't one video
    const titleEl = el.querySelector('#video-title');
    const aria = el.querySelector('a[aria-label]')?.getAttribute('aria-label') ?? '';
    const title =
      titleEl?.getAttribute('title')?.trim() ||
      text(titleEl) ||
      text(el.querySelector('yt-lockup-metadata-view-model h3, h3')) ||
      aria.replace(/\s+\d+\s+(hours?|minutes?|seconds?)(,?\s+\d+\s+(minutes?|seconds?))*\s*$/i, '').trim();
    if (!title) return null;
    const channel =
      text(el.querySelector('ytd-channel-name #text, ytd-channel-name a, #byline, .ytContentMetadataViewModelMetadataRow a, .ytContentMetadataViewModelMetadataText')) || null;
    return { videoId: id, title: title.slice(0, 300), channel: channel?.slice(0, 200) ?? null, durationSec };
  };

  const collect = (root: Element, selector: string) => {
    const seen = new Set<string>();
    const out: { videoId: string; title: string; channel: string | null; durationSec: number }[] = [];
    for (const el of root.querySelectorAll(selector)) {
      if (out.length >= LIMIT) break;
      if (!visible(el)) continue;
      const v = readItem(el);
      if (v && !seen.has(v.videoId)) {
        seen.add(v.videoId);
        out.push(v);
      }
    }
    return out;
  };

  const ITEMS =
    'ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, ytd-playlist-video-renderer, ytd-rich-grid-media, yt-lockup-view-model';
  const sections: PageSection[] = [];
  const add = (kind: PageSectionKind, title: string, items: PageVideo[]) => {
    if (items.length) sections.push({ kind, title, url: location.href, items });
  };

  // Playlist or Mix panel beside the video.
  for (const panel of document.querySelectorAll('ytd-playlist-panel-renderer')) {
    if (!visible(panel)) continue;
    const items = collect(panel, 'ytd-playlist-panel-video-renderer');
    if (items.length) {
      add('playlist', text(panel.querySelector('h3')) || 'Playlist', items);
      break;
    }
  }
  // Search results.
  const search = [...document.querySelectorAll('ytd-search')].find(visible);
  if (search) {
    const q = new URL(location.href).searchParams.get('search_query') ?? '';
    add('search', q ? `Search: ${q}` : 'Search results', collect(search, ITEMS));
  }
  // Up next / related videos on a watch page.
  const related = [...document.querySelectorAll('ytd-watch-next-secondary-results-renderer')].find(visible);
  if (related) add('related', 'Up next', collect(related, ITEMS));
  // Channel, playlist and other browse pages.
  const browse = [...document.querySelectorAll('ytd-browse')].find(visible);
  if (browse) add('page', document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '') || 'This page', collect(browse, ITEMS));

  return sections;
}

const KINDS: PageSectionKind[] = ['playlist', 'search', 'related', 'page'];

/** Re-check everything coming back from the page before it reaches the queue. */
export function sanitizeSections(raw: unknown): PageSection[] {
  if (!Array.isArray(raw)) return [];
  const out: PageSection[] = [];
  for (const s of raw as Partial<PageSection>[]) {
    if (!s || !KINDS.includes(s.kind as PageSectionKind) || !Array.isArray(s.items)) continue;
    const items = s.items
      .filter(
        (i): i is PageVideo =>
          !!i && typeof i.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(i.videoId) && typeof i.title === 'string' && i.title.length > 0 && Number.isFinite(i.durationSec),
      )
      .slice(0, MAX_SECTION_ITEMS)
      .map((i) => ({ videoId: i.videoId, title: i.title.slice(0, 300), channel: typeof i.channel === 'string' ? i.channel.slice(0, 200) : null, durationSec: i.durationSec }));
    if (items.length) out.push({ kind: s.kind as PageSectionKind, title: String(s.title ?? '').slice(0, 200) || 'This page', url: String(s.url ?? ''), items });
  }
  return out;
}

export const isYouTubePage = (url: string | undefined) => {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' && (u.hostname === 'www.youtube.com' || u.hostname === 'youtube.com');
  } catch {
    return false;
  }
};

/** Scan a tab. Throws if Chrome doesn't allow it (e.g. the popup wasn't opened from the toolbar). */
export async function scanTab(tabId: number): Promise<PageSection[]> {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: scanYouTubePage });
  return sanitizeSections(res?.result);
}
