import { AlertCircle, Check, Clock, Pause } from 'lucide-react';
import type { QueueItem } from '../types/models.ts';
import { Spinner } from './ui/index.ts';

export function StatusPill({ item }: { item: QueueItem }) {
  const pct = item.progress !== null ? ` ${Math.round(item.progress * 100)}%` : '';
  const base = 'inline-flex items-center gap-1 whitespace-nowrap text-[11.5px] tabular-nums';
  switch (item.status) {
    case 'loading':
      return <span className={`${base} text-muted`}><Spinner className="size-3" />Reading…</span>;
    case 'ready':
      return <span className={`${base} text-muted`}>Ready</span>;
    case 'unavailable':
      return <span className={`${base} text-bad`} title={item.statusMessage ?? ''}><AlertCircle className="size-3" />Unavailable</span>;
    case 'queued':
      return <span className={`${base} text-muted`}><Clock className="size-3" />Queued</span>;
    case 'downloading':
      return item.phase === 'merging' ? (
        <span className={`${base} text-accent`}><Spinner className="size-3" />Merging</span>
      ) : (
        <span className={`${base} text-accent`}><Spinner className="size-3" />{pct.trim() || 'Downloading'}</span>
      );
    case 'converting':
      return <span className={`${base} text-accent`}><Spinner className="size-3" />Converting{pct}</span>;
    case 'paused':
      return <span className={`${base} text-warn`}><Pause className="size-3" />Paused{pct}</span>;
    case 'completed':
      return <span className={`${base} text-ok`}><Check className="size-3" />Done</span>;
    case 'failed':
      return <span className={`${base} text-bad`} title={item.statusMessage ?? ''}><AlertCircle className="size-3" />Failed</span>;
    case 'canceled':
      return <span className={`${base} text-muted`}>Canceled</span>;
  }
}
