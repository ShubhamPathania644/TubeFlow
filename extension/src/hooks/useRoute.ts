import { useCallback, useEffect, useState } from 'react';

export type View = 'queue' | 'batches' | 'history' | 'settings';
export interface Route {
  view: View;
  batch: string | null;
  /** Playlist URL to open the import sheet for (deep link from the popup). */
  importUrl: string | null;
}

const VIEWS: View[] = ['queue', 'batches', 'history', 'settings'];

export function parseHash(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query);
  const view = (VIEWS as string[]).includes(path) ? (path as View) : 'queue';
  return { view, batch: params.get('batch'), importUrl: params.get('import') };
}

export function toHash(r: Partial<Route> & { view: View }): string {
  const p = new URLSearchParams();
  if (r.batch) p.set('batch', r.batch);
  if (r.importUrl) p.set('import', r.importUrl);
  const q = p.toString();
  return `#/${r.view}${q ? `?${q}` : ''}`;
}

/** Hash-based routing so views survive reloads and the popup can deep-link. */
export function useRoute() {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const l = () => setRoute(parseHash(location.hash));
    addEventListener('hashchange', l);
    return () => removeEventListener('hashchange', l);
  }, []);
  const navigate = useCallback((r: Partial<Route> & { view: View }) => {
    const h = toHash(r);
    if (h !== location.hash) location.hash = h;
  }, []);
  return [route, navigate] as const;
}
