import { AlertCircle, CheckCircle2, ExternalLink, FolderOpen, History, RotateCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, EmptyState, IconButton, Sheet, useToast } from '../components/ui/index.ts';
import { useRightsGate } from '../components/RightsGate.tsx';
import { request } from '../services/backgroundApi.ts';
import type { HistoryEntry, PersistedState } from '../types/models.ts';
import { formatBytes, formatDate, plural } from '../utils/format.ts';
import { PageHeader } from './PageHeader.tsx';

/** Which browser-managed files still exist on disk (chrome.downloads tracks deletions). */
function useFileExistence(entries: HistoryEntry[]) {
  const [exists, setExists] = useState<Record<number, boolean>>({});
  const ids = entries.flatMap((e) => (e.chromeDownloadId !== null ? [e.chromeDownloadId] : []));
  const key = ids.join(',');
  useEffect(() => {
    let alive = true;
    Promise.all(ids.map((id) => chrome.downloads.search({ id }).then((r) => [id, Boolean(r[0]?.exists)] as const))).then(
      (pairs) => alive && setExists(Object.fromEntries(pairs)),
      () => {},
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return exists;
}

export function HistoryPage({ state }: { state: PersistedState }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const toast = useToast();
  const gate = useRightsGate();
  const entries = [...state.history].sort((a, b) => b.completedAt - a.completedAt);
  const exists = useFileExistence(entries);

  const showFolder = () => chrome.downloads.showDefaultFolder();
  const clear = async () => {
    const r = await request({ kind: 'history:clear' });
    toast(`Cleared ${plural(r.removed, 'entry', 'entries')}`, 'info');
    setConfirmClear(false);
  };
  const retry = (e: HistoryEntry) =>
    gate(async () => {
      const r = await request({ kind: 'queue:addUrls', urls: [e.url] });
      toast(r.added.length ? `Added “${e.title}” back to the queue` : '“' + e.title + '” is already in the queue', 'info');
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="History" subtitle="Completed and failed jobs.">
        <Button onClick={showFolder} data-testid="open-downloads-folder"><FolderOpen className="size-3.5" />Downloads folder</Button>
        <Button variant="danger" onClick={() => setConfirmClear(true)} disabled={!entries.length} data-testid="clear-history"><Trash2 className="size-3.5" />Clear…</Button>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {entries.length === 0 ? (
          <EmptyState icon={<History className="size-9" strokeWidth={1.25} />} title="No downloads yet">
            Finished jobs appear here with their file name, size and location.
          </EmptyState>
        ) : (
          <table className="w-full text-left text-[12.5px]" data-testid="history-table">
            <thead className="sticky top-0 bg-bg text-[11.5px] text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pl-5 font-medium">Name</th>
                <th className="font-medium">Format</th>
                <th className="font-medium text-right">Size</th>
                <th className="pl-4 font-medium">Finished</th>
                <th className="font-medium">Location</th>
                <th className="w-24 pr-5" />
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const fileGone = e.chromeDownloadId !== null && exists[e.chromeDownloadId] === false;
                return (
                  <tr key={e.id} className="border-b border-line hover:bg-fg/[0.025]">
                    <td className="max-w-0 py-2 pl-5">
                      <div className="flex items-center gap-2">
                        {e.status === 'completed' ? <CheckCircle2 className="size-3.5 shrink-0 text-ok" /> : <AlertCircle className="size-3.5 shrink-0 text-bad" />}
                        <div className="min-w-0">
                          <p className="truncate font-medium" title={e.title}>{e.title}</p>
                          <p className="truncate text-[11.5px] text-muted" title={e.error ?? e.fileName}>{e.status === 'failed' ? e.error : e.fileName}</p>
                        </div>
                      </div>
                    </td>
                    <td className="text-muted">{e.format}</td>
                    <td className="text-right text-muted tabular-nums">{formatBytes(e.sizeBytes)}</td>
                    <td className="whitespace-nowrap pl-4 text-muted">{formatDate(e.completedAt)}</td>
                    <td className="max-w-[220px] truncate font-mono text-[11px] text-muted" title={e.outputPath ?? ''}>{fileGone ? <span className="font-sans text-warn">File moved or deleted</span> : (e.outputPath ?? '—')}</td>
                    <td className="pr-5">
                      <div className="flex justify-end">
                        {e.status === 'failed' && <IconButton label="Retry" onClick={() => retry(e)}><RotateCw className="size-3.5" /></IconButton>}
                        {e.chromeDownloadId !== null && !fileGone && e.status === 'completed' && (
                          <>
                            <IconButton label="Open file" onClick={() => chrome.downloads.open(e.chromeDownloadId!)}><ExternalLink className="size-3.5" /></IconButton>
                            <IconButton label="Show in Finder" onClick={() => chrome.downloads.show(e.chromeDownloadId!)}><FolderOpen className="size-3.5" /></IconButton>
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
