import {
  describeOutput,
  describeSourceAudio,
  describeSourceVideo,
  estimateSize,
  outputKey,
  supportedQualities,
  supportedTypes,
  type OutputSettings,
  type OutputType,
  type VideoQuality,
} from '@tubeflow/shared';
import { ArrowDownToLine, ExternalLink, FolderOpen, Inbox, Layers, Pause, Play, PlugZap, RotateCw, Square, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { AddMediaBar } from '../components/AddMediaBar.tsx';
import { ItemProgressBar, progressText } from '../components/ItemProgress.tsx';
import { mergeOutputs, OutputConfigurator } from '../components/OutputConfigurator.tsx';
import { OutputPicker } from '../components/OutputPicker.tsx';
import { StatusPill } from '../components/StatusPill.tsx';
import { Thumb } from '../components/Thumb.tsx';
import { Button, Checkbox, EmptyState, IconButton, ProgressBar, useToast } from '../components/ui/index.ts';
import { backgroundApi, request } from '../services/backgroundApi.ts';
import type { HelperStatus } from '../types/messages.ts';
import type { Batch, PersistedState, QueueItem } from '../types/models.ts';
import { idsFor, itemActions } from '../utils/actions.ts';
import { formatBytes, formatDuration, plural } from '../utils/format.ts';
import { overallProgress, summarize } from '../utils/summary.ts';

const intersect = <T,>(lists: T[][]): T[] => (lists.length ? lists.reduce((a, b) => a.filter((x) => b.includes(x))) : []);

/** Job + queue commands with toasts for outcomes and errors. */
function useCommands() {
  const toast = useToast();
  const wrap =
    <A extends unknown[]>(fn: (...a: A) => Promise<string | null>) =>
    async (...a: A) => {
      try {
        const msg = await fn(...a);
        if (msg) toast(msg, 'info');
      } catch (e) {
        toast((e as Error).message, 'bad');
      }
    };
  return {
    download: wrap(async (ids: string[]) => {
      const r = await request({ kind: 'jobs:start', ids });
      return r.queued ? `Queued ${plural(r.queued, 'download')}` : null;
    }),
    pause: wrap(async (ids: string[]) => {
      const r = await request({ kind: 'jobs:pause', ids });
      if (r.errors.length) throw new Error(r.errors.join(' · '));
      return null;
    }),
    cancel: wrap(async (ids: string[]) => {
      const r = await request({ kind: 'jobs:cancel', ids });
      return r.canceled ? `Canceled ${plural(r.canceled, 'item')}` : null;
    }),
    retry: wrap(async (ids: string[]) => {
      const r = await request({ kind: 'queue:retry', ids });
      return r.retried ? `Retrying ${plural(r.retried, 'item')}` : null;
    }),
    remove: wrap(async (ids: string[]) => {
      const r = await request({ kind: 'queue:remove', ids });
      return `Removed ${plural(r.removed, 'item')}`;
    }),
    clearFinished: wrap(async () => {
      const r = await request({ kind: 'queue:clearFinished' });
      return `Cleared ${plural(r.removed, 'finished item')}`;
    }),
    setOutput: wrap(async (ids: string[], patch: Partial<OutputSettings>) => {
      await request({ kind: 'queue:setOutput', ids, output: patch });
      return null;
    }),
    open: wrap(async (path: string, reveal: boolean) => {
      const r = await backgroundApi.call({ type: 'openPath', path, reveal });
      if (!r.ok) throw new Error(r.error.message);
      return null;
    }),
  };
}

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
  const cmd = useCommands();
  const toast = useToast();
  const items = useMemo(() => (batch ? state.items.filter((i) => i.batchId === batch.id) : state.items), [state.items, batch]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const helperConnected = helper?.state === 'connected';

  const sel = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected]);
  useEffect(() => {
    if (selectAllToken) setSelected(new Set(items.map((i) => i.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a "select batch" navigation happens
  }, [selectAllToken]);

  const toggle = (id: string) => {
    anchor.current = id;
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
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
  const allSelected = items.length > 0 && sel.length === items.length;

  const removeSel = async (ids: string[]) => {
    await cmd.remove(ids);
    setSelected(new Set());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
      e.preventDefault();
      setSelected(new Set(items.map((i) => i.id)));
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && sel.length) {
      e.preventDefault();
      const ids = idsFor(sel, 'remove');
      if (ids.length) void removeSel(ids);
    } else if (e.key === 'Escape') setSelected(new Set());
  };

  const scope = sel.length ? sel : items;
  const can = {
    download: idsFor(scope, 'download'),
    pause: idsFor(sel, 'pause'),
    resume: idsFor(sel, 'resume'),
    cancel: idsFor(sel, 'cancel'),
    retry: idsFor(scope, 'retry'),
    remove: idsFor(sel, 'remove'),
  };
  // "Format" menu: the selected rows, or else everything in the queue that hasn't been downloaded yet.
  const bulkTargets = sel.length ? sel.filter(editable) : items.filter((i) => editable(i) && i.status !== 'completed');
  const bulkLocked = (sel.length ? sel : items).filter((i) => !editable(i)).length;
  const bulkValue = bulkTargets.length
    ? bulkTargets.every((i) => outputKey(i.output) === outputKey(bulkTargets[0]!.output)) ? bulkTargets[0]!.output : null
    : sel.length ? null : state.settings.defaultOutput;
  const setBulk = async (patch: Partial<OutputSettings>) => {
    const next = { ...(bulkValue ?? state.settings.defaultOutput), ...patch };
    try {
      if (bulkTargets.length) await request({ kind: 'queue:setOutput', ids: bulkTargets.map((i) => i.id), output: patch });
      // Without a selection this is "for everything", so links added later match too.
      if (!sel.length) await request({ kind: 'settings:update', patch: { defaultOutput: { ...state.settings.defaultOutput, ...patch } } });
      const what = describeOutput(next);
      const parts = [
        bulkTargets.length ? `${plural(bulkTargets.length, 'item')} set to ${what}` : `New links will download as ${what}`,
        bulkTargets.length && !sel.length ? 'new links too' : '',
        bulkLocked ? `${plural(bulkLocked, 'queued or running item')} kept ${bulkLocked === 1 ? 'its' : 'their'} format` : '',
      ].filter(Boolean);
      toast(parts.join(' · '), 'info');
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  };
  const finished = items.filter((i) => i.status === 'completed' || i.status === 'canceled').length;
  const summary = summarize(items);
  const waiting = state.items.filter((i) => i.status === 'queued').length;
  const running = state.items.filter((i) => i.status === 'downloading' || i.status === 'converting').length;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col outline-none" tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="border-b border-line px-5 pb-3 pt-4">
          <AddMediaBar onImportPlaylist={onImportPlaylist} />
        </div>

        {helper?.state === 'error' && helper.problem === 'not-installed' && (
          <div className="flex items-center gap-3 border-b border-line bg-accent/[0.07] px-5 py-2 text-[12.5px]" data-testid="setup-banner">
            <PlugZap className="size-4 shrink-0 text-accent" />
            <span><b>One more step:</b> TubeFlow needs its desktop helper to download. Setup is one command in Terminal.</span>
            <a href="#/settings" className="ml-auto shrink-0 font-medium text-accent hover:underline">Finish setup</a>
          </div>
        )}

        {waiting > 0 && helper?.state === 'error' && helper.problem !== 'not-installed' && (
          <div className="flex items-center gap-3 border-b border-line bg-warn/[0.08] px-5 py-2 text-[12.5px]" data-testid="waiting-banner">
            <PlugZap className="size-4 shrink-0 text-warn" />
            <span>{plural(waiting, 'download')} waiting for the desktop helper.</span>
            <Button size="sm" className="ml-auto" onClick={() => backgroundApi.connectHelper()}>Connect</Button>
            <a href="#/settings" className="text-[12px] text-accent hover:underline">Details</a>
          </div>
        )}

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
          <label className="ml-2 flex items-center gap-1.5 text-[12px] text-muted" onClick={(e) => e.stopPropagation()}>
            {sel.length ? 'Format for selected' : 'Format for all'}
            <OutputPicker
              value={bulkValue}
              onChange={setBulk}
              label={sel.length ? 'Format and quality for the selected items' : 'Format and quality for every item in the queue and new links'}
              placeholder={sel.length && !bulkTargets.length ? 'Locked' : 'Mixed'}
              className={`w-[184px] ${sel.length && !bulkTargets.length ? 'pointer-events-none opacity-40' : ''}`}
              testId="bulk-format"
            />
          </label>
          {(running > 0 || waiting > 0) && !sel.length && (
            <span className="text-[12px] text-muted" data-testid="activity">· {running} running{waiting ? `, ${waiting} queued` : ''} · up to {state.settings.maxConcurrent} at once</span>
          )}
          <span className="ml-auto flex items-center gap-1">
            {can.retry.length > 0 && <Button variant="ghost" size="sm" onClick={() => cmd.retry(can.retry)} data-testid="retry"><RotateCw className="size-3" />Retry{can.retry.length > 1 ? ` ${can.retry.length}` : ''}</Button>}
            {can.pause.length > 0 && <Button variant="ghost" size="sm" onClick={() => cmd.pause(can.pause)} data-testid="pause"><Pause className="size-3" />Pause</Button>}
            {can.resume.length > 0 && <Button variant="ghost" size="sm" onClick={() => cmd.download(can.resume)} data-testid="resume"><Play className="size-3" />Resume</Button>}
            {can.cancel.length > 0 && <Button variant="ghost" size="sm" onClick={() => cmd.cancel(can.cancel)} data-testid="cancel"><Square className="size-3" />Cancel</Button>}
            {!sel.length && finished > 0 && <Button variant="ghost" size="sm" onClick={cmd.clearFinished}>Clear finished</Button>}
            {can.remove.length > 0 && <Button variant="danger" size="sm" onClick={() => removeSel(can.remove)} data-testid="remove-selected"><Trash2 className="size-3" />Remove {can.remove.length}</Button>}
            {can.download.length > 0 && (
              <Button variant="primary" size="sm" className="ml-1" onClick={() => cmd.download(can.download)} data-testid="download">
                <ArrowDownToLine className="size-3" />
                {sel.length ? `Download ${can.download.length}` : `Download all ${can.download.length}`}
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
                <QueueRow key={item.id} item={item} selected={selected.has(item.id)} helperConnected={helperConnected} onClick={clickRow} onToggle={toggle} cmd={cmd} onRemove={() => removeSel([item.id])} />
              ))}
            </ul>
          )}
        </div>
      </div>

      <Inspector state={state} helper={helper} selection={sel} cmd={cmd} onRemove={removeSel} />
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

type Cmd = ReturnType<typeof useCommands>;

function RowActions({ item, cmd, onRemove }: { item: QueueItem; cmd: Cmd; onRemove: () => void }) {
  const a = itemActions(item);
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <div className="flex justify-end">
      {a.download && <IconButton label="Download" data-testid="row-download" onClick={stop(() => cmd.download([item.id]))}><ArrowDownToLine className="size-3.5" /></IconButton>}
      {a.pause && <IconButton label="Pause" data-testid="row-pause" onClick={stop(() => cmd.pause([item.id]))}><Pause className="size-3.5" /></IconButton>}
      {a.resume && <IconButton label="Resume" data-testid="row-resume" onClick={stop(() => cmd.download([item.id]))}><Play className="size-3.5" /></IconButton>}
      {a.retry && <IconButton label="Retry" onClick={stop(() => cmd.retry([item.id]))}><RotateCw className="size-3.5" /></IconButton>}
      {a.reveal && <IconButton label="Show in Finder" data-testid="row-reveal" onClick={stop(() => cmd.open(item.outputPath!, true))}><FolderOpen className="size-3.5" /></IconButton>}
      {a.cancel && <IconButton label="Cancel" data-testid="row-cancel" onClick={stop(() => cmd.cancel([item.id]))}><Square className="size-3" /></IconButton>}
      {a.remove && !a.cancel && <IconButton label="Remove" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={stop(onRemove)}><X className="size-3.5" /></IconButton>}
    </div>
  );
}

function QueueRow({ item, selected, helperConnected, onClick, onToggle, cmd, onRemove }: {
  item: QueueItem; selected: boolean; helperConnected: boolean; onClick: (e: MouseEvent, i: QueueItem) => void; onToggle: (id: string) => void; cmd: Cmd; onRemove: () => void;
}) {
  const size = item.status === 'completed' ? item.bytesTotal : estimateSize(item.output, item);
  const line = progressText(item, helperConnected);
  return (
    <li
      data-testid="queue-row"
      data-status={item.status}
      data-video-id={item.videoId}
      aria-selected={selected}
      onClick={(e) => onClick(e, item)}
      className={`group grid cursor-default grid-cols-[16px_96px_minmax(0,1fr)_164px_72px_92px_84px] items-center gap-3 border-b border-line px-5 py-2 animate-fade-in ${selected ? 'bg-accent/[0.09]' : 'hover:bg-fg/[0.025]'}`}
    >
      <Checkbox checked={selected} onClick={(e) => e.stopPropagation()} onChange={() => onToggle(item.id)} aria-label={`Select ${item.title || item.videoId}`} />
      <Thumb src={item.thumbnail} durationSec={item.durationSec} />
      <div className="min-w-0">
        {item.title ? <p className="truncate font-medium" title={item.title} data-testid="row-title">{item.title}</p> : <div className="h-3.5 w-2/3 animate-pulse rounded bg-fg/[0.08]" />}
        <p className="mt-0.5 truncate text-[12px] text-muted">
          {item.channel ?? (item.status === 'loading' ? ' ' : 'YouTube')}
          {item.durationSec != null && ` · ${formatDuration(item.durationSec)}`}
        </p>
        {line && <p data-testid="row-detail" className={`mt-0.5 truncate text-[11.5px] tabular-nums ${line.tone === 'bad' ? 'text-bad' : line.tone === 'ok' ? 'text-ok' : 'text-muted'}`} title={line.text}>{line.text}</p>}
        <ItemProgressBar item={item} className="mt-1.5 max-w-[320px]" />
      </div>
      {editable(item) && item.status !== 'completed' && item.status !== 'unavailable' ? (
        <OutputPicker value={item.output} info={item} onChange={(patch) => cmd.setOutput([item.id], patch)} label={`Format and quality for ${item.title || item.videoId}`} className="w-full" testId="row-format" />
      ) : (
        <span className="truncate text-[12px] text-muted" data-testid="row-format">{describeOutput(item.output, item.source)}</span>
      )}
      <span className="text-right text-[12px] text-muted tabular-nums" title={item.status === 'completed' ? 'File size' : size ? 'Estimated size' : 'Size not reported by the source'}>
        {size ? `${item.status === 'completed' ? '' : '≈ '}${formatBytes(size)}` : '—'}
      </span>
      <StatusPill item={item} />
      <RowActions item={item} cmd={cmd} onRemove={onRemove} />
    </li>
  );
}

function Inspector({ state, helper, selection, cmd, onRemove }: { state: PersistedState; helper: HelperStatus | null; selection: QueueItem[]; cmd: Cmd; onRemove: (ids: string[]) => void }) {
  const toast = useToast();
  const setDefaults = (patch: Partial<OutputSettings>) =>
    request({ kind: 'settings:update', patch: { defaultOutput: { ...state.settings.defaultOutput, ...patch } } }).catch((e: Error) => toast(e.message, 'bad'));
  const setOutput = (patch: Partial<OutputSettings>) =>
    request({ kind: 'queue:setOutput', ids: selection.map((i) => i.id), output: patch }).catch((e: Error) => toast(e.message, 'bad'));

  return (
    <aside className="w-[288px] shrink-0 overflow-y-auto border-l border-line bg-sidebar/60 p-4" data-testid="inspector">
      {selection.length === 0 ? (
        <>
          <h3 className="text-[13px] font-semibold">New items</h3>
          <p className="mb-4 mt-0.5 text-[12px] text-muted">Output settings for links you add next.</p>
          <OutputConfigurator value={state.settings.defaultOutput} onChange={setDefaults} testId="defaults-config" />
          {helper?.state !== 'connected' && (
            <p className="mt-4 rounded-md bg-fg/[0.04] p-2.5 text-[11.5px] leading-snug text-muted">
              Downloads, conversion and quality details need the desktop helper. <a href="#/settings" className="text-accent hover:underline">Set it up</a>
            </p>
          )}
        </>
      ) : selection.length === 1 ? (
        <SingleItem item={selection[0]!} helperConnected={helper?.state === 'connected'} onChange={setOutput} cmd={cmd} onRemove={onRemove} />
      ) : (
        <MultiItems items={selection} onChange={setOutput} cmd={cmd} onRemove={onRemove} />
      )}
    </aside>
  );
}

const editable = (i: QueueItem) => !['downloading', 'converting', 'queued'].includes(i.status);

function SingleItem({ item, helperConnected, onChange, cmd, onRemove }: { item: QueueItem; helperConnected: boolean; onChange: (p: Partial<OutputSettings>) => void; cmd: Cmd; onRemove: (ids: string[]) => void }) {
  const size = item.status === 'completed' ? item.bytesTotal : estimateSize(item.output, item);
  const line = progressText(item, helperConnected);
  const maxH = item.videoHeights?.length ? Math.max(...item.videoHeights) : null;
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
        <dt className="text-muted">Source video</dt>
        <dd data-testid="inspector-source-video">{item.source ? (describeSourceVideo(item.source.video) ?? 'None') : <span className="text-muted">Not read yet</span>}</dd>
        <dt className="text-muted">Source audio</dt>
        <dd data-testid="inspector-source-audio">{item.source ? (describeSourceAudio(item.source.audio) ?? 'None') : <span className="text-muted">Not read yet</span>}</dd>
        <dt className="text-muted">Qualities</dt>
        <dd data-testid="inspector-heights">{item.videoHeights === null ? <span className="text-muted">Not read yet</span> : item.videoHeights.length ? item.videoHeights.map((h) => `${h}p`).join(', ') : 'Audio only'}</dd>
        <dt className="text-muted">{item.status === 'completed' ? 'File size' : 'Est. size'}</dt>
        <dd>{size ? `${item.status === 'completed' ? '' : '≈ '}${formatBytes(size)}` : <span className="text-muted">Not reported</span>}</dd>
        <dt className="text-muted">Status</dt>
        <dd><StatusPill item={item} /></dd>
      </dl>
      {(line || item.status === 'downloading' || item.status === 'converting' || item.status === 'paused') && (
        <div className="space-y-1.5" data-testid="inspector-progress">
          {line && <p className={`text-[12px] tabular-nums ${line.tone === 'bad' ? 'text-bad' : line.tone === 'ok' ? 'text-ok' : 'text-muted'}`}>{line.text}</p>}
          <ItemProgressBar item={item} />
        </div>
      )}
      {editable(item) ? (
        <OutputConfigurator
          value={item.output}
          onChange={onChange}
          types={supportedTypes(item)}
          qualities={supportedQualities(item)}
          // MP4 prefers H.264, which YouTube offers up to 1080p.
          bestHeight={maxH && item.output.type === 'mp4' ? Math.min(maxH, 1080) : maxH}
          source={item.source}
          testId="item-config"
        />
      ) : (
        <p className="text-[12px] text-muted">Output: {describeOutput(item.output, item.source)} · settings are locked while the job is queued or running.</p>
      )}
      <Actions items={[item]} cmd={cmd} onRemove={onRemove} />
    </div>
  );
}

function MultiItems({ items, onChange, cmd, onRemove }: { items: QueueItem[]; onChange: (p: Partial<OutputSettings>) => void; cmd: Cmd; onRemove: (ids: string[]) => void }) {
  const sizes = items.map((i) => estimateSize(i.output, i));
  const known = sizes.filter((s): s is number => s !== null);
  const editableItems = items.filter(editable);
  const types = intersect<OutputType>(editableItems.map((i) => supportedTypes(i)));
  const qualities = intersect<VideoQuality>(editableItems.map((i) => supportedQualities(i)));
  return (
    <div className="space-y-4 animate-fade-in" data-testid="inspector-multi">
      <div>
        <h3 className="text-[13px] font-semibold">{plural(items.length, 'item')} selected</h3>
        <p className="mt-0.5 text-[12px] text-muted">
          {known.length ? `≈ ${formatBytes(known.reduce((a, b) => a + b, 0))}${known.length < items.length ? ` for ${known.length} of ${items.length}` : ' total'}` : 'Sizes not reported yet'}
        </p>
      </div>
      {editableItems.length > 0 ? (
        <>
          <OutputConfigurator value={mergeOutputs(editableItems.map((i) => i.output))} onChange={onChange} types={types} qualities={qualities} testId="multi-config" />
          <p className="text-[11.5px] leading-snug text-muted">
            Changes apply to {editableItems.length === items.length ? 'every selected item' : `${editableItems.length} of ${items.length} (others are queued or running)`}. Each uses the closest quality it offers.
          </p>
        </>
      ) : (
        <p className="text-[12px] text-muted">Settings are locked while these jobs are queued or running.</p>
      )}
      <Actions items={items} cmd={cmd} onRemove={onRemove} />
    </div>
  );
}

function Actions({ items, cmd, onRemove }: { items: QueueItem[]; cmd: Cmd; onRemove: (ids: string[]) => void }) {
  const ids = (a: Parameters<typeof idsFor>[1]) => idsFor(items, a);
  const single = items.length === 1 ? items[0]! : null;
  return (
    <div className="flex flex-wrap gap-2 border-t border-line pt-3">
      {ids('download').length > 0 && <Button size="sm" variant="primary" onClick={() => cmd.download(ids('download'))} data-testid="inspector-download"><ArrowDownToLine className="size-3" />Download</Button>}
      {ids('resume').length > 0 && <Button size="sm" variant="primary" onClick={() => cmd.download(ids('resume'))}><Play className="size-3" />Resume</Button>}
      {ids('pause').length > 0 && <Button size="sm" onClick={() => cmd.pause(ids('pause'))}><Pause className="size-3" />Pause</Button>}
      {ids('retry').length > 0 && <Button size="sm" onClick={() => cmd.retry(ids('retry'))}><RotateCw className="size-3" />Retry</Button>}
      {single?.status === 'completed' && single.outputPath && (
        <>
          <Button size="sm" onClick={() => cmd.open(single.outputPath!, false)} data-testid="inspector-open"><ExternalLink className="size-3" />Open</Button>
          <Button size="sm" onClick={() => cmd.open(single.outputPath!, true)}><FolderOpen className="size-3" />Show in Finder</Button>
        </>
      )}
      {ids('downloadAgain').length > 0 && <Button size="sm" onClick={() => cmd.download(ids('downloadAgain'))}><RotateCw className="size-3" />Download again</Button>}
      {ids('cancel').length > 0 && <Button size="sm" variant="danger" onClick={() => cmd.cancel(ids('cancel'))}><Square className="size-3" />Cancel</Button>}
      {ids('remove').length > 0 && <Button size="sm" variant="danger" onClick={() => onRemove(ids('remove'))}><Trash2 className="size-3" />Remove</Button>}
    </div>
  );
}
