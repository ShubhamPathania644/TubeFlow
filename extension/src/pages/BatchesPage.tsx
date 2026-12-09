import { parseMediaUrl } from '@tubeflow/shared';
import { Layers, ListVideo, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button, EmptyState, ProgressBar, Sheet, TextInput, useToast } from '../components/ui/index.ts';
import { useRightsGate } from '../components/RightsGate.tsx';
import { request } from '../services/backgroundApi.ts';
import type { Batch, PersistedState } from '../types/models.ts';
import { formatDate, formatTotalDuration, plural } from '../utils/format.ts';
import { overallProgress, summarize } from '../utils/summary.ts';
import { PageHeader } from './PageHeader.tsx';

export function BatchesPage({ state, onOpenBatch, onImportPlaylist }: { state: PersistedState; onOpenBatch: (id: string) => void; onImportPlaylist: (url: string) => void }) {
  const [url, setUrl] = useState('');
  const [confirm, setConfirm] = useState<Batch | null>(null);
  const toast = useToast();
  const gate = useRightsGate();
  const batches = [...state.batches].sort((a, b) => b.createdAt - a.createdAt);

  const importNow = () => {
    const p = parseMediaUrl(url);
    if (!p.ok || p.kind !== 'playlist') {
      toast(p.ok ? 'That’s a video link. Paste it in the Queue instead.' : 'Paste a YouTube playlist link (youtube.com/playlist?list=…).', 'bad');
      return;
    }
    gate(() => {
      onImportPlaylist(p.canonicalUrl);
      setUrl('');
    });
  };

  const removeBatch = async (removeItems: boolean) => {
    if (!confirm) return;
    const r = await request({ kind: 'batch:remove', id: confirm.id, removeItems });
    toast(removeItems ? `Removed “${confirm.name}” and ${plural(r.removed, 'item')}` : `Ungrouped “${confirm.name}”`, 'info');
    setConfirm(null);
  };
  const confirmCount = confirm ? state.items.filter((i) => i.batchId === confirm.id).length : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Batches" subtitle="Groups of videos added together or imported from a playlist.">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); importNow(); }}>
          <TextInput value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Playlist link" className="w-64" data-testid="batch-import-url" />
          <Button variant="primary" type="submit" disabled={!url.trim()} data-testid="batch-import"><ListVideo className="size-3.5" />Import playlist</Button>
        </form>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {batches.length === 0 ? (
          <EmptyState icon={<Layers className="size-9" strokeWidth={1.25} />} title="No batches yet">
            Paste several links at once in the Queue, or import a playlist, to process videos together.
          </EmptyState>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-3">
            {batches.map((b) => {
              const items = state.items.filter((i) => i.batchId === b.id);
              const s = summarize(items);
              const progress = overallProgress(items);
              const duration = items.reduce((a, i) => a + (i.durationSec ?? 0), 0);
              return (
                <article key={b.id} data-testid="batch-card" className="flex flex-col rounded-xl border border-line bg-raised p-4 shadow-[0_1px_2px_rgb(0_0_0/0.04)] animate-fade-in">
                  <header className="flex items-start gap-2.5">
                    <span className="mt-0.5 rounded-md bg-accent/10 p-1.5 text-accent">{b.kind === 'playlist' ? <ListVideo className="size-4" /> : <Layers className="size-4" />}</span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate font-semibold" title={b.name}>{b.name}</h3>
                      <p className="text-[12px] text-muted">
                        {b.kind === 'playlist' ? 'Playlist' : 'Links'} · {formatDate(b.createdAt)}{duration ? ` · ${formatTotalDuration(duration)}` : ''}
                      </p>
                    </div>
                  </header>
                  <dl className="mt-4 grid grid-cols-5 gap-1 text-center">
                    {([['Total', s.total, ''], ['Done', s.completed, 'text-ok'], ['Active', s.processing, 'text-accent'], ['Failed', s.failed, s.failed ? 'text-bad' : ''], ['Left', s.remaining, '']] as const).map(([l, n, tone]) => (
                      <div key={l}>
                        <dd className={`text-[17px] font-semibold tabular-nums ${tone}`}>{n}</dd>
                        <dt className="text-[11px] text-muted">{l}</dt>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-4 space-y-1">
                    <ProgressBar value={progress ?? 0} tone={s.completed === s.total && s.total > 0 ? 'ok' : 'accent'} />
                    <p className="text-[11.5px] text-muted">{progress === null ? 'Not started' : `${s.completed} of ${s.total} completed`}</p>
                  </div>
                  <footer className="mt-4 flex gap-2 border-t border-line pt-3">
                    <Button size="sm" onClick={() => onOpenBatch(b.id)} data-testid="batch-open">Select in queue</Button>
                    <Button size="sm" variant="danger" className="ml-auto" onClick={() => setConfirm(b)}><Trash2 className="size-3" />Remove…</Button>
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </div>
      <Sheet
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        width={420}
        title={`Remove “${confirm?.name ?? ''}”?`}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button onClick={() => removeBatch(false)}>Keep items</Button>
            <Button variant="primary" className="!bg-bad" onClick={() => removeBatch(true)}>Remove {plural(confirmCount, 'item')}</Button>
          </>
        }
      >
        <p>“Keep items” ungroups the batch and leaves its videos in the queue. Items that are being processed are never removed.</p>
      </Sheet>
    </div>
  );
}
