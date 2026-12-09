import type { QueueItem } from '../types/models.ts';
import { baseName, formatBytes, formatEta, formatSpeed } from '../utils/format.ts';
import { ActivityBar, ProgressBar } from './ui/index.ts';

/** One line describing what's happening to an item right now, from real reported values only. */
export function progressText(i: QueueItem, helperConnected: boolean): { text: string; tone: 'muted' | 'bad' | 'ok' } | null {
  const pct = i.progress !== null ? `${Math.round(i.progress * 100)}%` : null;
  const bytes = i.bytesDone ? (i.bytesTotal ? `${formatBytes(i.bytesDone)} of ${formatBytes(i.bytesTotal)}` : formatBytes(i.bytesDone)) : null;
  switch (i.status) {
    case 'downloading':
      if (i.phase === 'merging') return { text: 'Merging video and audio…', tone: 'muted' };
      return { text: [pct, bytes, formatSpeed(i.speed), formatEta(i.eta)].filter(Boolean).join(' · ') || 'Starting…', tone: 'muted' };
    case 'converting':
      return { text: `Converting to MP3${pct ? ` · ${pct}` : '…'}`, tone: 'muted' };
    case 'queued':
      return { text: helperConnected ? 'Waiting for a free slot' : 'Waiting for the desktop helper', tone: 'muted' };
    case 'loading':
      return i.autoStart ? { text: 'Starts when details have loaded', tone: 'muted' } : null;
    case 'paused':
      return { text: i.statusMessage ?? `Paused${pct ? ` at ${pct}` : ''}${bytes ? ` · ${bytes}` : ''}`, tone: i.statusMessage ? 'bad' : 'muted' };
    case 'completed':
      return { text: baseName(i.outputPath) || 'Saved', tone: 'ok' };
    case 'failed':
    case 'unavailable':
      return i.statusMessage ? { text: i.statusMessage, tone: 'bad' } : null;
    default:
      return null;
  }
}

export function ItemProgressBar({ item, className = '' }: { item: QueueItem; className?: string }) {
  const running = item.status === 'downloading' || item.status === 'converting';
  if (running && (item.progress === null || item.phase === 'merging')) return <ActivityBar className={className} />;
  if (running || item.status === 'paused') return <ProgressBar value={item.progress} className={className} />;
  return null;
}
