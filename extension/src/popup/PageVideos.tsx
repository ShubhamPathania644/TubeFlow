import { thumbnailFor } from '@tubeflow/shared';
import { ChevronDown, ListPlus, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, IconButton } from '../components/ui/index.ts';
import { Thumb } from '../components/Thumb.tsx';
import { request } from '../services/backgroundApi.ts';
import { isYouTubePage, scanTab, type PageSection } from '../services/pageScan.ts';
import type { PersistedState } from '../types/models.ts';
import { formatDuration, plural } from '../utils/format.ts';

const KIND_LABEL: Record<PageSection['kind'], string> = { playlist: 'Playlist', search: 'Search', related: 'Up next', page: 'Page' };

type Notice = { tone: 'ok' | 'info' | 'bad'; text: string };

/**
 * "On this page": every song the YouTube tab is showing (search results, Mix/playlist panel, Up next),
 * addable in one go. Collapsed it offers "Add all"; the toggle shows the list to pick from.
 */
export function PageVideos({
  tab,
  state,
  gated,
  onNotice,
}: {
  tab: chrome.tabs.Tab | null;
  state: PersistedState;
  gated: (action: () => void) => void;
  onNotice: (n: Notice) => void;
}) {
  const [sections, setSections] = useState<PageSection[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const youTube = tab?.id !== undefined && isYouTubePage(tab.url);

  const scan = async () => {
    if (!youTube) return;
    setScanning(true);
    try {
      const s = await scanTab(tab!.id!);
      setSections(s);
      setActive((a) => (a < s.length ? a : 0));
    } catch {
      setSections([]); // Chrome only allows this from the toolbar icon; nothing to show otherwise
    } finally {
      setScanning(false);
    }
  };
  useEffect(() => {
    void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab?.id, tab?.url]);

  const queued = useMemo(() => new Set(state.items.map((i) => i.videoId)), [state.items]);
  const section = sections?.[active] ?? null;
  // New songs start ticked; ones already in the queue start unticked.
  useEffect(() => {
    if (section) setUnchecked(new Set(section.items.filter((i) => queued.has(i.videoId)).map((i) => i.videoId)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  if (!youTube || !sections?.length || !section) return null;
  const fresh = section.items.filter((i) => !queued.has(i.videoId));
  const chosen = open ? section.items.filter((i) => !unchecked.has(i.videoId)) : fresh;
  const allTicked = chosen.length === section.items.length;
  const toggleItem = (id: string) =>
    setUnchecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const add = () =>
    gated(async () => {
      setAdding(true);
      try {
        const r = await request({
          kind: 'queue:addPlaylist',
          playlist: { id: `${section.kind}:${section.url}`, title: section.title, url: section.url },
          entries: chosen.map((i) => ({ videoId: i.videoId, title: i.title, durationSec: i.durationSec, channel: i.channel })),
          output: state.settings.defaultOutput,
        });
        onNotice(
          r.added.length
            ? { tone: 'ok', text: `Added ${plural(r.added.length, 'song')}${r.duplicates.length ? ` · ${r.duplicates.length} already queued` : ''}` }
            : { tone: 'info', text: 'Those songs are already in the queue' },
        );
      } catch (e) {
        onNotice({ tone: 'bad', text: (e as Error).message });
      } finally {
        setAdding(false);
      }
    });

  return (
    <div className="mx-4 mb-3 rounded-lg border border-line bg-raised" data-testid="page-videos" data-kind={section.kind}>
      <div className="flex items-center gap-2 p-2 pl-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent/10 text-accent"><ListPlus className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-muted">On this page</p>
          <p className="truncate text-[12.5px] font-medium" title={section.title} data-testid="page-videos-title">
            {section.title} · {plural(section.items.length, 'song')}
          </p>
        </div>
        <IconButton label="Scan the page again (after scrolling to load more)" onClick={scan} disabled={scanning} data-testid="page-rescan">
          <RefreshCw className={`size-3.5 ${scanning ? 'animate-spin' : ''}`} />
        </IconButton>
      </div>

      {sections.length > 1 && (
        <div className="flex gap-1 px-2.5 pb-2" role="tablist">
          {sections.map((s, n) => (
            <button
              key={s.kind}
              type="button"
              role="tab"
              aria-selected={n === active}
              onClick={() => setActive(n)}
              data-testid={`page-tab-${s.kind}`}
              className={`rounded-full px-2 py-0.5 text-[11.5px] ${n === active ? 'bg-accent/15 font-medium text-accent' : 'text-muted hover:bg-fg/[0.05]'}`}
            >
              {KIND_LABEL[s.kind]} · {s.items.length}
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className="border-t border-line">
          <label className="flex items-center gap-2 px-2.5 py-1.5 text-[11.5px] text-muted">
            <Checkbox
              checked={allTicked}
              indeterminate={!allTicked && chosen.length > 0}
              onChange={() => setUnchecked(allTicked ? new Set(section.items.map((i) => i.videoId)) : new Set())}
              data-testid="page-select-all"
            />
            {chosen.length} of {section.items.length} selected
          </label>
          <ul className="max-h-[230px] overflow-y-auto border-t border-line" data-testid="page-video-list">
            {section.items.map((i) => (
              <li key={i.videoId}>
                <label className="flex cursor-default items-center gap-2 px-2.5 py-1 hover:bg-fg/[0.03]" data-testid="page-video" data-video-id={i.videoId}>
                  <Checkbox checked={!unchecked.has(i.videoId)} onChange={() => toggleItem(i.videoId)} aria-label={`Select ${i.title}`} />
                  <Thumb src={thumbnailFor(i.videoId)} className="h-[27px] w-12 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px]" title={i.title}>{i.title}</span>
                    <span className="block truncate text-[11px] text-muted">
                      {[i.channel, formatDuration(i.durationSec), queued.has(i.videoId) ? 'in queue' : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-line p-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          data-testid="page-toggle"
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-accent hover:bg-accent/10"
        >
          <ChevronDown className={`size-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          {open ? 'Hide songs' : 'Show all songs'}
        </button>
        <Button size="sm" variant="primary" className="ml-auto" onClick={add} disabled={!chosen.length || adding} data-testid="page-add">
          {adding ? 'Adding…' : !chosen.length ? 'All in queue' : open ? `Add ${chosen.length}` : `Add all ${chosen.length}`}
        </Button>
      </div>
    </div>
  );
}
