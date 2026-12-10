import { extractUrls, parseMediaUrl, thumbnailFor, type ParsedMediaUrl } from '@tubeflow/shared';
import { ArrowUpRight, Check, CheckCircle2, AlertCircle, ListVideo, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HelperBadge, Logo } from '../components/Brand.tsx';
import { RIGHTS_TEXT } from '../components/RightsGate.tsx';
import { Thumb } from '../components/Thumb.tsx';
import { Button } from '../components/ui/index.ts';
import { useAppState } from '../hooks/useAppState.ts';
import { useHelperStatus } from '../hooks/useHelperStatus.ts';
import { toHash, type Route } from '../hooks/useRoute.ts';
import { useTheme } from '../hooks/useTheme.ts';
import { PageVideos } from './PageVideos.tsx';
import { request } from '../services/backgroundApi.ts';
import { ItemProgressBar, progressText } from '../components/ItemProgress.tsx';
import { RUNNING_STATUSES, type PersistedState } from '../types/models.ts';
import { formatBytes, plural } from '../utils/format.ts';

type Notice = { tone: 'ok' | 'info' | 'bad'; text: string } | null;

async function openDashboard(route: Partial<Route> & { view: Route['view'] } = { view: 'queue' }) {
  const base = chrome.runtime.getURL('src/dashboard/index.html');
  const url = base + toHash(route);
  const [existing] = await chrome.tabs.query({ url: `${base}*` });
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true, url });
    if (existing.windowId !== undefined) await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
  window.close();
}

interface CurrentTab {
  title: string;
  parsed: Extract<ParsedMediaUrl, { ok: true }>;
}

export function Popup({ initial }: { initial: PersistedState }) {
  const state = useAppState(initial) ?? initial;
  const helper = useHelperStatus(false); // don't launch the helper just to open the popup
  useTheme(state.settings.theme);
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [tab, setTab] = useState<CurrentTab | null>(null);
  const [askRights, setAskRights] = useState<null | (() => void)>(null);
  const autoAdded = useRef(false);

  const inQueue = new Set(state.items.map((i) => i.videoId));
  const queued = state.items.filter((i) => i.status !== 'completed' && i.status !== 'canceled').length;
  const running = state.items.filter((i) => RUNNING_STATUSES.includes(i.status));
  const waiting = state.items.filter((i) => i.status === 'queued').length;
  const paused = state.items.filter((i) => i.status === 'paused').length;
  const recent = [...state.history].sort((a, b) => b.completedAt - a.completedAt).slice(0, 3);

  const [browserTab, setBrowserTab] = useState<chrome.tabs.Tab | null>(null);
  useEffect(() => {
    // The tab the popup was opened over (or, for tests, ?tabId=…).
    const forced = Number(new URLSearchParams(location.search).get('tabId'));
    const target = forced ? chrome.tabs.get(forced).then((t) => [t]) : chrome.tabs.query({ active: true, currentWindow: true });
    void target.then(([t]) => {
      setBrowserTab(t ?? null);
      if (!t?.url) return;
      const parsed = parseMediaUrl(t.url);
      if (parsed.ok) setTab({ title: (t.title ?? '').replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''), parsed });
    });
  }, []);

  const gated = (action: () => void) => (state.settings.rightsAcknowledged ? action() : setAskRights(() => action));

  const addVideos = async (urls: string[]) => {
    try {
      const r = await request({ kind: 'queue:addUrls', urls });
      if (r.added.length) setNotice({ tone: 'ok', text: `Added ${plural(r.added.length, 'video')}${r.duplicates.length ? ` · ${r.duplicates.length} already queued` : ''}` });
      else if (r.duplicates.length) setNotice({ tone: 'info', text: 'Already in the queue' });
      return r;
    } catch (e) {
      setNotice({ tone: 'bad', text: (e as Error).message });
      return null;
    }
  };

  // Optional: add the current YouTube video as soon as the popup opens.
  useEffect(() => {
    if (!tab || autoAdded.current || !state.settings.autoAddCurrentTab || !state.settings.rightsAcknowledged) return;
    if (tab.parsed.kind !== 'video' || inQueue.has(tab.parsed.videoId)) return;
    autoAdded.current = true;
    void addVideos([tab.parsed.canonicalUrl]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, state.settings.autoAddCurrentTab]);

  const submit = () => {
    const parsed = extractUrls(text);
    const videos = parsed.flatMap((p) => (p.parsed.ok && p.parsed.kind === 'video' ? [p.parsed.canonicalUrl] : []));
    const playlist = parsed.find((p) => p.parsed.ok && p.parsed.kind === 'playlist');
    if (!videos.length && !playlist) {
      setNotice({ tone: 'bad', text: 'Paste a YouTube video or playlist link.' });
      return;
    }
    gated(async () => {
      if (videos.length) {
        const r = await addVideos(videos);
        if (r && !playlist) setText('');
      }
      if (playlist?.parsed.ok) void openDashboard({ view: 'queue', importUrl: playlist.parsed.canonicalUrl });
    });
  };

  return (
    <div className="w-[340px] select-none" data-testid="popup">
      <header className="flex items-center gap-2 px-4 pb-3 pt-3.5">
        <Logo />
        <span className="text-[14px] font-semibold tracking-[-0.01em]">TubeFlow</span>
        <span className="ml-auto"><HelperBadge status={helper} compact /></span>
      </header>

      {askRights ? (
        <div className="mx-4 mb-3 space-y-2.5 rounded-lg border border-line bg-raised p-3" data-testid="popup-rights">
          <p className="text-[12px] leading-snug">{RIGHTS_TEXT}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" onClick={() => setAskRights(null)}>Cancel</Button>
            <Button size="sm" variant="primary" data-testid="popup-rights-accept" onClick={async () => {
              await request({ kind: 'settings:update', patch: { rightsAcknowledged: true } });
              const a = askRights;
              setAskRights(null);
              a();
            }}>I understand</Button>
          </div>
        </div>
      ) : (
        <div className="px-4">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <input
              autoFocus
              value={text}
              onChange={(e) => { setText(e.target.value); setNotice(null); }}
              placeholder="Paste a YouTube link"
              data-testid="popup-input"
              className="h-7 min-w-0 flex-1 rounded-md border border-line bg-raised px-2.5 text-[12.5px] outline-none placeholder:text-faint focus:border-accent"
            />
            <Button variant="primary" type="submit" disabled={!text.trim()} data-testid="popup-add"><Plus className="size-3.5" />Add</Button>
          </form>
          <p className={`mt-1.5 min-h-[16px] text-[11.5px] ${notice?.tone === 'bad' ? 'text-bad' : notice?.tone === 'ok' ? 'text-ok' : 'text-muted'}`} data-testid="popup-notice" aria-live="polite">
            {notice?.text ?? ''}
          </p>
        </div>
      )}

      {tab && (
        <div className="mx-4 mb-3 flex items-center gap-2.5 rounded-lg border border-line bg-raised p-2" data-testid="popup-current-tab">
          {tab.parsed.kind === 'video' ? <Thumb src={thumbnailFor(tab.parsed.videoId)} className="h-9 w-16" /> : <span className="flex h-9 w-16 items-center justify-center rounded-md bg-accent/10 text-accent"><ListVideo className="size-4" /></span>}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-muted">This tab</p>
            <p className="truncate text-[12.5px] font-medium" title={tab.title}>{tab.title || 'YouTube'}</p>
          </div>
          {tab.parsed.kind === 'video' ? (
            inQueue.has(tab.parsed.videoId) ? (
              <span className="inline-flex items-center gap-1 pr-1 text-[12px] text-ok"><Check className="size-3.5" />Queued</span>
            ) : (
              <Button size="sm" onClick={() => tab.parsed.kind === 'video' && gated(() => void addVideos([tab.parsed.canonicalUrl]))} data-testid="popup-add-tab">Add</Button>
            )
          ) : (
            <Button size="sm" onClick={() => gated(() => void openDashboard({ view: 'queue', importUrl: tab.parsed.canonicalUrl }))}>Import…</Button>
          )}
        </div>
      )}

      <PageVideos tab={browserTab} state={state} gated={gated} onNotice={setNotice} />

      <div className="mx-4 flex items-center justify-between border-t border-line py-2.5 text-[12px] text-muted">
        <span data-testid="popup-counts">
          {plural(queued, 'item')} in queue
          {running.length ? ` · ${running.length} downloading` : ''}
          {waiting ? ` · ${waiting} waiting` : ''}
          {paused ? ` · ${paused} paused` : ''}
        </span>
      </div>

      {running.length > 0 && (
        <div className="mx-4 border-t border-line pb-2 pt-2.5" data-testid="popup-running">
          <p className="mb-1.5 text-[11.5px] font-medium text-muted">In progress</p>
          <ul className="space-y-2">
            {running.slice(0, 3).map((i) => (
              <li key={i.id} className="text-[12px]">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate" title={i.title}>{i.title || i.videoId}</span>
                  <span className="shrink-0 text-[11px] text-muted tabular-nums">{progressText(i, helper?.state === 'connected')?.text.split(' · ')[0] ?? ''}</span>
                </div>
                <ItemProgressBar item={i} className="mt-1" />
              </li>
            ))}
          </ul>
          {running.length > 3 && <p className="mt-1.5 text-[11px] text-muted">and {running.length - 3} more</p>}
        </div>
      )}

      <div className="mx-4 border-t border-line pb-1 pt-2.5">
        <p className="mb-1.5 text-[11.5px] font-medium text-muted">Recent downloads</p>
        {recent.length === 0 ? (
          <p className="pb-2 text-[12px] text-faint" data-testid="popup-recent-empty">Finished downloads will appear here.</p>
        ) : (
          <ul className="space-y-1 pb-1">
            {recent.map((h) => (
              <li key={h.id} className="flex items-center gap-2 text-[12px]">
                {h.status === 'completed' ? <CheckCircle2 className="size-3.5 shrink-0 text-ok" /> : <AlertCircle className="size-3.5 shrink-0 text-bad" />}
                <span className="min-w-0 flex-1 truncate" title={h.fileName}>{h.title}</span>
                <span className="text-muted tabular-nums">{h.status === 'completed' ? formatBytes(h.sizeBytes) : 'Failed'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-line p-3">
        <Button className="w-full" onClick={() => openDashboard()} data-testid="popup-open-dashboard">Open dashboard <ArrowUpRight className="size-3.5" /></Button>
      </div>
    </div>
  );
}
