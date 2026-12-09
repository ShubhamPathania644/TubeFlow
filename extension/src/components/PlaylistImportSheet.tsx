import { thumbnailFor, type OutputSettings, type ProbeResult } from '@tubeflow/shared';
import { AlertCircle, ListVideo } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { backgroundApi, request } from '../services/backgroundApi.ts';
import { formatDuration, formatTotalDuration, plural } from '../utils/format.ts';
import { OutputConfigurator } from './OutputConfigurator.tsx';
import { Thumb } from './Thumb.tsx';
import { Button, Checkbox, Sheet, Spinner, useToast } from './ui/index.ts';

type PlaylistProbe = Extract<ProbeResult, { kind: 'playlist' }>;

/** Reads a playlist through the helper, lets the user pick entries and output settings, then adds them as one batch. */
export function PlaylistImportSheet({
  url,
  defaults,
  onClose,
  onAdded,
  onOpenSettings,
}: {
  url: string | null;
  defaults: OutputSettings;
  onClose: () => void;
  onAdded: () => void;
  onOpenSettings: () => void;
}) {
  const [data, setData] = useState<PlaylistProbe | null>(null);
  const [error, setError] = useState<{ message: string; helper: boolean } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [output, setOutput] = useState<OutputSettings>(defaults);
  const [adding, setAdding] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!url) return;
    let alive = true;
    setData(null);
    setError(null);
    setOutput(defaults);
    backgroundApi.call({ type: 'probe', url }).then(
      (r) => {
        if (!alive) return;
        if (!r.ok) return setError({ message: r.error.message, helper: r.error.code === 'HELPER_UNAVAILABLE' });
        const p = r.result as ProbeResult;
        if (p.kind !== 'playlist') return setError({ message: 'That link is not a playlist.', helper: false });
        setData(p);
        setSelected(new Set(p.entries.map((e) => e.id)));
      },
      (e: Error) => alive && setError({ message: e.message, helper: false }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-probe only when the URL changes
  }, [url]);

  const entries = data?.entries ?? [];
  const chosen = useMemo(() => entries.filter((e) => selected.has(e.id)), [entries, selected]);
  const totalSec = chosen.reduce((a, e) => a + (e.durationSec ?? 0), 0);
  const all = entries.length > 0 && chosen.length === entries.length;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const add = async () => {
    if (!data) return;
    setAdding(true);
    try {
      const r = await request({
        kind: 'queue:addPlaylist',
        playlist: { id: data.id, title: data.title, url: data.url },
        entries: chosen.map((e) => ({ videoId: e.id, title: e.title, durationSec: e.durationSec, channel: e.channel })),
        output,
      });
      const parts = [`Added ${plural(r.added.length, 'video')} from “${data.title}”`];
      if (r.duplicates.length) parts.push(`${r.duplicates.length} already in the queue`);
      toast(parts.join(' · '), r.added.length ? 'ok' : 'info');
      onAdded();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setAdding(false);
    }
  };

  return (
    <Sheet
      open={url !== null}
      onClose={onClose}
      width={720}
      testId="playlist-sheet"
      title={<span className="flex items-center gap-2"><ListVideo className="size-4 text-accent" />{data ? data.title : 'Import playlist'}</span>}
      footer={
        <>
          {data && <span className="mr-auto text-[12px] text-muted">{chosen.length} of {entries.length} selected · {formatTotalDuration(totalSec)}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={add} disabled={!chosen.length || adding} data-testid="playlist-add">
            {adding ? 'Adding…' : `Add ${plural(chosen.length, 'video')}`}
          </Button>
        </>
      }
    >
      {!data && !error && (
        <div className="flex items-center gap-2 py-10 text-muted justify-center"><Spinner /> Reading playlist with the desktop helper…</div>
      )}
      {error && (
        <div className="flex gap-2.5 py-4" data-testid="playlist-error">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-bad" />
          <div className="space-y-2">
            <p>{error.helper ? 'Playlist import needs the desktop helper, which isn’t connected.' : error.message}</p>
            {error.helper && <Button size="sm" onClick={onOpenSettings}>Open helper settings</Button>}
          </div>
        </div>
      )}
      {data && (
        <div className="grid grid-cols-[1fr_200px] gap-5">
          <div className="min-w-0">
            <label className="mb-1 flex items-center gap-2 border-b border-line pb-2 text-[12px] text-muted">
              <Checkbox checked={all} indeterminate={!all && chosen.length > 0} onChange={() => setSelected(all ? new Set() : new Set(entries.map((e) => e.id)))} data-testid="playlist-select-all" />
              {data.channel ? `${data.channel} · ` : ''}{plural(entries.length, 'video')}
            </label>
            {entries.length === 0 && <p className="py-6 text-center text-muted">This playlist has no available videos.</p>}
            <ul className="divide-y divide-line" data-testid="playlist-entries">
              {entries.map((e, n) => (
                <li key={e.id}>
                  <label className="flex cursor-pointer items-center gap-2.5 py-1.5">
                    <Checkbox checked={selected.has(e.id)} onChange={() => toggle(e.id)} />
                    <span className="w-6 text-right text-[11px] text-faint tabular-nums">{n + 1}</span>
                    <Thumb src={thumbnailFor(e.id)} className="h-9 w-16" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{e.title}</span>
                      {e.channel && <span className="block truncate text-[11.5px] text-muted">{e.channel}</span>}
                    </span>
                    <span className="text-[11.5px] text-muted tabular-nums">{formatDuration(e.durationSec)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-2 text-[12px] font-semibold">Output for all selected</p>
            <OutputConfigurator value={output} onChange={(p) => setOutput((o) => ({ ...o, ...p }))} />
            <p className="mt-3 text-[11.5px] leading-snug text-muted">Each video uses the closest quality it actually offers. You can change items individually later.</p>
          </div>
        </div>
      )}
    </Sheet>
  );
}
