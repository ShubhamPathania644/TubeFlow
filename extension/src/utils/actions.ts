import type { QueueItem } from '../types/models.ts';

/** Which job controls apply to an item, derived only from its real state. */
export function itemActions(i: QueueItem) {
  return {
    download: i.status === 'ready' || (i.status === 'loading' && !i.autoStart),
    downloadAgain: i.status === 'completed',
    pause: i.status === 'queued' || (i.status === 'downloading' && i.phase !== 'merging'),
    resume: i.status === 'paused',
    cancel: ['queued', 'downloading', 'converting', 'paused'].includes(i.status) || (i.status === 'loading' && i.autoStart),
    retry: ['failed', 'canceled', 'unavailable'].includes(i.status),
    reveal: i.status === 'completed' && Boolean(i.outputPath),
    remove: i.status !== 'downloading' && i.status !== 'converting',
  };
}

export type ActionName = keyof ReturnType<typeof itemActions>;

export function idsFor(items: QueueItem[], action: ActionName) {
  return items.filter((i) => itemActions(i)[action]).map((i) => i.id);
}
