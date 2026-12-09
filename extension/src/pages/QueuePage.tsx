import {
  estimateSize,
  supportedQualities,
  supportedTypes,
  type OutputSettings,
  type OutputType,
  type VideoQuality,
  describeOutput,
} from '@tubeflow/shared';
import { ExternalLink, Inbox, Layers, RotateCw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { AddMediaBar } from '../components/AddMediaBar.tsx';
import { mergeOutputs, OutputConfigurator } from '../components/OutputConfigurator.tsx';
import { StatusPill } from '../components/StatusPill.tsx';
import { Thumb } from '../components/Thumb.tsx';
import { Button, Checkbox, EmptyState, IconButton, ProgressBar, useToast } from '../components/ui/index.ts';
import { request } from '../services/backgroundApi.ts';
import type { HelperStatus } from '../types/messages.ts';
import type { Batch, PersistedState, QueueItem } from '../types/models.ts';
import { formatBytes, formatDuration, plural } from '../utils/format.ts';
import { overallProgress, summarize } from '../utils/summary.ts';

const RETRYABLE = new Set(['unavailable', 'failed', 'canceled']);
const intersect = <T,>(lists: T[][]): T[] => (lists.length ? lists.reduce((a, b) => a.filter((x) => b.includes(x))) : []);

export function QueuePage({
  state,
  helper,
  batch,
  selectAllToken,
  onClearBatch,
  onImportPlaylist,
}: {
  state: PersistedState;
  helper: HelperStatus | null;
  batch: Batch | null;
  selectAllToken: number;
  onClearBatch: () => void;
  onImportPlaylist: (url: string) => void;
}) {
  const toast = useToast();
  const items = useMemo(() => (batch ? state.items.filter((i) => i.batchId === batch.id) : state.items), [state.items, batch]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);

  // Drop selections for items that no longer exist (removed elsewhere, e.g. from the popup).
  const sel = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected]);
  useEffect(() => {
    if (selectAllToken) setSelected(new Set(items.map((i) => i.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a "select batch" navigation happens
  }, [selectAllToken]);

  const clickRow = (e: MouseEvent, item: QueueItem) => {
    if (e.shiftKey && anchor.current) {
      const a = items.findIndex((i) => i.id === anchor.current);
      const b = items.findIndex((i) => i.id === item.id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSelected(new Set(items.slice(lo, hi + 1).map((i) => i.id)));
      return;
    }
    anchor.current = item.id;
    if (e.metaKey || e.ctrlKey) toggle(item.id);
    else setSelected(new Set([item.id]));
  };
  const toggle = (id: string) => {
    anchor.current = id;
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  const allSelected = items.length > 0 && sel.length === items.length;

  const remove = async (ids: string[]) => {
    const r = await request({ kind: 'queue:remove', ids });
    toast(`Removed ${plural(r.removed, 'item')}`, 'info');
    setSelected(new Set());
  };
  const retry = async (ids: string[]) => {
    const r = await request({ kind: 'queue:retry', ids });
    if (r.retried) toast(`Retrying ${plural(r.retried, 'item')}`, 'info');
  };
  const clearFinished = async () => {
    const r = await request({ kind: 'queue:clearFinished' });
    toast(`Cleared ${plural(r.removed, 'finished item')}`, 'info');
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
      e.preventDefault();
      setSelected(new Set(items.map((i) => i.id)));
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && sel.length) {
      e.preventDefault();
      void remove(sel.map((i) => i.id));
    } else if (e.key === 'Escape') setSelected(new Set());
  };

  const retryable = (sel.length ? sel : items).filter((i) => RETRYABLE.has(i.status));
  const finished = items.filter((i) => i.status === 'completed' || i.status === 'canceled').length;
  const summary = summarize(items);

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col outline-none" tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="border-b border-line px-5 pb-3 pt-4">
          <AddMediaBar onImportPlaylist={onImportPlaylist} />
        </div>

        {batch && (
          <div className="flex items-center gap-4 border-b border-line bg-fg/[0.02] px-5 py-2.5" data-testid="batch-summary">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 py-0.5 pl-2 pr-1 text-[12px] font-medium text-accent">
              <Layers className="size-3" />
              <span className="max-w-[240px] truncate">{batch.name}</span>
              <button type="button" onClick={onClearBatch} aria-label="Show all items" className="rounded-full p-0.5 hover:bg-accent/15"><X className="size-3" /></button>
            </span>
            <SummaryStrip summary={summary} />
            <ProgressBar value={overallProgress(items)} className="ml-auto w-32" />
          </div>
        )}

        <div className="flex h-10 items-center gap-2 border-b border-line px-5">
          <Checkbox
            aria-label="Select all"
            data-testid="select-all"
            checked={allSelected}
            indeterminate={!allSelected && sel.length > 0}
            disabled={!items.length}
            onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)))}
          />
          <span className="ml-1 text-[12px] text-muted" data-testid="queue-count">
            {sel.length ? `${sel.length} of ${plural(items.length, 'item')} selected` : plural(items.length, 'item')}
          </span>
          <span className="ml-auto flex items-center gap-1">
            {retryable.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => retry(retryable.map((i) => i.id))} data-testid="retry">
                <RotateCw className="size-3" /> Retry {retryable.length > 1 ? retryable.length : ''}
              </Button>
            )}
            {!sel.length && finished > 0 && <Button variant="ghost" size="sm" onClick={clearFinished}>Clear finished</Button>}
            {sel.length > 0 && (
              <Button variant="danger" size="sm" onClick={() => remove(sel.map((i) => i.id))} data-testid="remove-selected">
                <Trash2 className="size-3" /> Remove {sel.length}
              </Button>
            )}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto" data-testid="queue-list">
          {items.length === 0 ? (
            <EmptyState icon={<Inbox className="size-9" strokeWidth={1.25} />} title={batch ? 'This batch is empty' : 'Your queue is empty'}>
              Paste YouTube links above. Add several at once to create a batch, or paste a playlist link to pick its videos.
            </EmptyState>
          ) : (
            <ul>
              {items.map((item) => (
                <QueueRow key={item.id} item={item} selected={selected.has(item.id)} onClick={clickRow} onToggle={toggle} onRemove={() => remove([item.id])} />
              ))}
            </ul>
          )}
        </div>
      </div>

      <Inspector state={state} helper={helper} selection={sel} onRetry={retry} onRemove={remove} />
    </div>
  );
}

function SummaryStrip({ summary }: { summary: ReturnType<typeof summarize> }) {
  const cells: [string, number, string][] = [
    ['Total', summary.total, ''],
    ['Completed', summary.completed, 'text-ok'],
    ['Processing', summary.processing, 'text-accent'],
    ['Failed', summary.failed, summary.failed ? 'text-bad' : ''],
    ['Remaining', summary.remaining, ''],
  ];
  return (
    <dl className="flex gap-4 text-[12px]">
      {cells.map(([label, n, tone]) => (
        <div key={label} className="flex items-baseline gap-1">
          <dt className="text-muted">{label}</dt>
          <dd className={`font-semibold tabular-nums ${tone}`} data-testid={`summary-${label.toLowerCase()}`}>{n}</dd>
        </div>
      ))}
    </dl>
  );
}

function QueueRow({
  item,
  selected,
  onClick,
  onToggle,
  onRemove,
}: {
  item: QueueItem;
  selected: boolean;
  onClick: (e: MouseEvent, i: QueueItem) => void;
  onToggle: (id: string) => void;
  onRemove: () => void;
}) {
  const size = estimateSize(item.output, item);
  return (
    <li
      data-testid="queue-row"
      data-status={item.status}
      data-video-id={item.videoId}
      aria-selected={selected}
      onClick={(e) => onClick(e, item)}
      className={`group grid cursor-default grid-cols-[16px_96px_minmax(0,1fr)_120px_72px_96px_28px] items-center gap-3 border-b border-line px-5 py-2 animate-fade-in ${
        selected ? 'bg-accent/[0.09]' : 'hover:bg-fg/[0.025]'
      }`}
    >
      <Checkbox checked={selected} onClick={(e) => e.stopPropagation()} onChange={() => onToggle(item.id)} aria-label={`Select ${item.title || item.videoId}`} />
      <Thumb src={item.thumbnail} durationSec={item.durationSec} />
      <div className="min-w-0">
        {item.title ? (
          <p className="truncate font-medium" title={item.title} data-testid="row-title">{item.title}</p>
        ) : (
          <div className="h-3.5 w-2/3 animate-pulse rounded bg-fg/[0.08]" />
        )}
        <p className="mt-0.5 truncate text-[12px] text-muted">
          {item.channel ?? (item.status === 'loading' ? ' ' : 'YouTube')}
          {item.durationSec != null && ` · ${formatDuration(item.durationSec)}`}
        </p>
        {item.statusMessage && <p className="mt-0.5 truncate text-[11.5px] text-bad" title={item.statusMessage}>{item.statusMessage}</p>}
        <ProgressBar value={item.progress} className="mt-1.5 max-w-[240px]" />
      </div>
      <span className="truncate text-[12px] text-muted" data-testid="row-format">{describeOutput(item.output)}</span>
      <span className="text-right text-[12px] text-muted tabular-nums" title={size ? 'Estimated size' : 'Size not reported by the source'}>{size ? `≈ ${formatBytes(size)}` : '—'}</span>
      <StatusPill item={item} />
      <IconButton
        label="Remove"
        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
      >
        <X className="size-3.5" />
      </IconButton>
    </li>
  );
}

function Inspector({
  state,
  helper,
  selection,
  onRetry,
  onRemove,
}: {
  state: PersistedState;
  helper: HelperStatus | null;
  selection: QueueItem[];
  onRetry: (ids: string[]) => void;
  onRemove: (ids: string[]) => void;
}) {
  const toast = useToast();
  const setDefaults = (patch: Partial<OutputSettings>) =>
    request({ kind: 'settings:update', patch: { defaultOutput: { ...state.settings.defaultOutput, ...patch } } }).catch((e: Error) => toast(e.message, 'bad'));
  const setOutput = (patch: Partial<OutputSettings>) =>
    request({ kind: 'queue:setOutput', ids: selection.map((i) => i.id), output: patch }).catch((e: Error) => toast(e.message, 'bad'));

  const helperOff = helper?.state !== 'connected';

  return (
    <aside className="w-[288px] shrink-0 overflow-y-auto border-l border-line bg-sidebar/60 p-4" data-testid="inspector">
      {selection.length === 0 ? (
        <>
          <h3 className="text-[13px] font-semibold">New items</h3>
          <p className="mb-4 mt-0.5 text-[12px] text-muted">Output settings for links you add next.</p>
          <OutputConfigurator value={state.settings.defaultOutput} onChange={setDefaults} testId="defaults-config" />
          {helperOff && (
            <p className="mt-4 rounded-md bg-fg/[0.04] p-2.5 text-[11.5px] leading-snug text-muted">
              Without the desktop helper, TubeFlow shows titles but can’t confirm each video’s available qualities and sizes.
            </p>
          )}
        </>
      ) : selection.length === 1 ? (
        <SingleItem item={selection[0]!} onChange={setOutput} onRetry={onRetry} onRemove={onRemove} />
      ) : (
        <MultiItems items={selection} onChange={setOutput} onRetry={onRetry} onRemove={onRemove} />
      )}
    </aside>
  );
}

function SingleItem({ item, onChange, onRetry, onRemove }: { item: QueueItem; onChange: (p: Partial<OutputSettings>) => void; onRetry: (ids: string[]) => void; onRemove: (ids: string[]) => void }) {
  const size = estimateSize(item.output, item);
  const locked = !['ready', 'loading', 'unavailable', 'failed', 'canceled'].includes(item.status);
  return (
    <div className="space-y-4 animate-fade-in" data-testid="inspector-single">
      <Thumb src={item.thumbnail.replace('mqdefault', 'hqdefault')} durationSec={item.durationSec} className="aspect-video w-full" />
      <div>
        <h3 className="text-[13px] font-semibold leading-snug">{item.title || 'Loading…'}</h3>
        <a href={item.url} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-[12px] text-accent hover:underline">
          {item.channel ?? 'YouTube'} <ExternalLink className="size-3" />
        </a>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
        <dt className="text-muted">Duration</dt>
        <dd>{formatDuration(item.durationSec)}</dd>
        <dt className="text-muted">Qualities</dt>
        <dd data-testid="inspector-heights">{item.videoHeights === null ? <span className="text-muted">Not read yet</span> : item.videoHeights.length ? item.videoHeights.map((h) => `${h}p`).join(', ') : 'Audio only'}</dd>
        <dt className="text-muted">Est. size</dt>
        <dd>{size ? `≈ ${formatBytes(size)}` : <span className="text-muted">Not reported</span>}</dd>
        <dt className="text-muted">Status</dt>
        <dd><StatusPill item={item} /></dd>
      </dl>
      {item.statusMessage && <p className="rounded-md bg-bad/[0.07] p-2.5 text-[12px] text-bad">{item.statusMessage}</p>}
      {!locked && (
        <OutputConfigurator
          value={item.output}
          onChange={onChange}
          types={supportedTypes(item)}
          qualities={supportedQualities(item)}
          bestHeight={item.videoHeights?.length ? Math.max(...item.videoHeights) : null}
          testId="item-config"
        />
      )}
      <Actions items={[item]} onRetry={onRetry} onRemove={onRemove} />
    </div>
  );
}

function MultiItems({ items, onChange, onRetry, onRemove }: { items: QueueItem[]; onChange: (p: Partial<OutputSettings>) => void; onRetry: (ids: string[]) => void; onRemove: (ids: string[]) => void }) {
  const sizes = items.map((i) => estimateSize(i.output, i));
  const known = sizes.filter((s): s is number => s !== null);
  const types = intersect<OutputType>(items.map((i) => supportedTypes(i)));
  const qualities = intersect<VideoQuality>(items.map((i) => supportedQualities(i)));
  return (
    <div className="space-y-4 animate-fade-in" data-testid="inspector-multi">
      <div>
        <h3 className="text-[13px] font-semibold">{plural(items.length, 'item')} selected</h3>
        <p className="mt-0.5 text-[12px] text-muted">
          {known.length ? `≈ ${formatBytes(known.reduce((a, b) => a + b, 0))}${known.length < items.length ? ` for ${known.length} of ${items.length}` : ' total'}` : 'Sizes not reported yet'}
        </p>
      </div>
      <OutputConfigurator value={mergeOutputs(items.map((i) => i.output))} onChange={onChange} types={types} qualities={qualities} testId="multi-config" />
      <p className="text-[11.5px] leading-snug text-muted">Changes apply to every selected item. Each uses the closest quality it offers.</p>
      <Actions items={items} onRetry={onRetry} onRemove={onRemove} />
    </div>
  );
}

function Actions({ items, onRetry, onRemove }: { items: QueueItem[]; onRetry: (ids: string[]) => void; onRemove: (ids: string[]) => void }) {
  const retryable = items.filter((i) => RETRYABLE.has(i.status));
  return (
    <div className="flex gap-2 border-t border-line pt-3">
      {retryable.length > 0 && (
        <Button size="sm" onClick={() => onRetry(retryable.map((i) => i.id))}><RotateCw className="size-3" />Retry</Button>
      )}
      <Button size="sm" variant="danger" onClick={() => onRemove(items.map((i) => i.id))}><Trash2 className="size-3" />Remove</Button>
    </div>
  );
}
