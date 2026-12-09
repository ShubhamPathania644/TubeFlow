import { AlertCircle, CheckCircle2, ExternalLink, FolderOpen, History, RotateCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, EmptyState, IconButton, Sheet, useToast } from '../components/ui/index.ts';
import { useRightsGate } from '../components/RightsGate.tsx';
import { backgroundApi, request } from '../services/backgroundApi.ts';
import type { HelperStatus } from '../types/messages.ts';
import type { HistoryEntry, PersistedState } from '../types/models.ts';
import { formatBytes, formatDate, plural } from '../utils/format.ts';
import { PageHeader } from './PageHeader.tsx';

/**
 * Which recorded files still exist on disk, asked from the helper. Returns null
 * per path while unknown (helper offline or not asked yet) so nothing is
 * claimed either way.
 */
function useFileExistence(entries: HistoryEntry[], helperConnected: boolean) {
  const [exists, setExists] = useState<Record<string, boolean>>({});
  const paths = entries.flatMap((e) => (e.status === 'completed' && e.outputPath ? [e.outputPath] : []));
  const key = paths.join('\n');
  useEffect(() => {
    if (!helperConnected || !paths.length) return;
    let alive = true;
    backgroundApi.helper({ type: 'pathsExist', paths: paths.slice(0, 500) }).then(
      (r) => alive && setExists(r.exists),
      () => {},
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, helperConnected]);
  return (p: string | null) => (p && p in exists ? exists[p]! : null);
}

export function HistoryPage({ state, helper }: { state: PersistedState; helper: HelperStatus | null }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const toast = useToast();
  const gate = useRightsGate();
  const entries = [...state.history].sort((a, b) => b.completedAt - a.completedAt);
  const helperConnected = helper?.state === 'connected';
  const exists = useFileExistence(entries, helperConnected);

  const fail = (e: unknown) => toast((e as Error).message, 'bad');
  const open = (path: string, reveal: boolean) => backgroundApi.helper({ type: 'openPath', path, reveal }).catch(fail);
  const showFolder = async () => {
    try {
      const dir = await backgroundApi.helper({ type: 'resolveOutputDir', outputDir: state.settings.outputDir });
      if (!dir.exists) return toast(`${dir.path} doesn’t exist yet. It’s created with the first download.`, 'info');
      await backgroundApi.helper({ type: 'openPath', path: dir.path, reveal: false });
    } catch (e) {
      fail(e);
    }
  };
  const clear = async () => {
    const r = await request({ kind: 'history:clear' });
    toast(`Cleared ${plural(r.removed, 'entry', 'entries')}`, 'info');
    setConfirmClear(false);
  };
  const retry = (e: HistoryEntry) =>
    gate(async () => {
      try {
        const r = await request({ kind: 'jobs:retryUrl', url: e.url });
        toast(r.queued ? `Queued “${e.title}” again` : r.added ? `Added “${e.title}” back to the queue` : `“${e.title}” is already in the queue`, 'info');
      } catch (err) {
        fail(err);
      }
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="History" subtitle="Completed and failed jobs.">
        <Button onClick={showFolder} disabled={!helperConnected} title={helperConnected ? undefined : 'Needs the desktop helper'} data-testid="open-downloads-folder"><FolderOpen className="size-3.5" />Downloads folder</Button>
        <Button variant="danger" onClick={() => setConfirmClear(true)} disabled={!entries.length} data-testid="clear-history"><Trash2 className="size-3.5" />Clear…</Button>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {entries.length === 0 ? (
          <EmptyState icon={<History className="size-9" strokeWidth={1.25} />} title="No downloads yet">
            Finished jobs appear here with their file name, size and location.
          </EmptyState>
        ) : (
          <table className="w-full table-fixed text-left text-[12.5px]" data-testid="history-table">
            <colgroup>
              <col />
              <col className="w-[130px]" />
              <col className="w-[76px]" />
              <col className="w-[150px]" />
              <col className="w-[22%]" />
              <col className="w-[112px]" />
            </colgroup>
            <thead className="sticky top-0 bg-bg text-[11.5px] text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pl-5 font-medium">Name</th>
                <th className="pl-3 font-medium">Format</th>
                <th className="font-medium text-right">Size</th>
                <th className="pl-4 font-medium">Finished</th>
                <th className="font-medium">Location</th>
                <th className="pr-5" />
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const fileGone = exists(e.outputPath) === false;
                return (
                  <tr key={e.id} data-testid="history-row" data-status={e.status} className="border-b border-line hover:bg-fg/[0.025]">
                    <td className="max-w-0 py-2 pl-5">
                      <div className="flex items-center gap-2">
                        {e.status === 'completed' ? <CheckCircle2 className="size-3.5 shrink-0 text-ok" /> : <AlertCircle className="size-3.5 shrink-0 text-bad" />}
                        <div className="min-w-0">
                          <p className="truncate font-medium" title={e.title}>{e.title}</p>
                          <p className="truncate text-[11.5px] text-muted" title={e.error ?? e.fileName}>{e.status === 'failed' ? e.error : e.fileName}</p>
                        </div>
                      </div>
                    </td>
                    <td className="truncate pl-3 text-muted">{e.format}</td>
                    <td className="text-right text-muted tabular-nums">{formatBytes(e.sizeBytes)}</td>
                    <td className="whitespace-nowrap pl-4 text-muted">{formatDate(e.completedAt)}</td>
                    <td className="truncate font-mono text-[11px] text-muted" title={e.outputPath ?? ''}>{fileGone ? <span className="font-sans text-warn">File moved or deleted</span> : (e.outputPath ?? '—')}</td>
                    <td className="pr-5">
                      <div className="flex justify-end">
                        {e.status === 'failed' && <IconButton label="Retry" onClick={() => retry(e)}><RotateCw className="size-3.5" /></IconButton>}
                        {e.outputPath && !fileGone && e.status === 'completed' && helperConnected && (
                          <>
                            <IconButton label="Open file" data-testid="history-open" onClick={() => open(e.outputPath!, false)}><ExternalLink className="size-3.5" /></IconButton>
                            <IconButton label="Show in Finder" data-testid="history-reveal" onClick={() => open(e.outputPath!, true)}><FolderOpen className="size-3.5" /></IconButton>
                          </>
                        )}
                        <IconButton label="Remove from history" onClick={() => request({ kind: 'history:remove', ids: [e.id] })}><Trash2 className="size-3.5" /></IconButton>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <Sheet
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        width={400}
        title="Clear download history?"
        footer={
          <>
            <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
            <Button variant="primary" className="!bg-bad" onClick={clear} data-testid="confirm-clear-history">Clear {plural(entries.length, 'entry', 'entries')}</Button>
          </>
        }
      >
        <p>This removes the list only. Downloaded files stay where they are.</p>
      </Sheet>
    </div>
  );
}
