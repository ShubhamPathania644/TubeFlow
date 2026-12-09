import { ACTIVE_STATUSES, type QueueItem } from '../types/models.ts';

export interface Summary {
  total: number;
  completed: number;
  processing: number;
  failed: number;
  remaining: number;
}

/** Counts from real item states. "Failed" includes unavailable sources; "remaining" is everything not yet finished. */
export function summarize(items: QueueItem[]): Summary {
  const s: Summary = { total: items.length, completed: 0, processing: 0, failed: 0, remaining: 0 };
  for (const i of items) {
    if (i.status === 'completed') s.completed++;
    else if (i.status === 'failed' || i.status === 'unavailable') s.failed++;
    else if (ACTIVE_STATUSES.includes(i.status)) s.processing++;
    if (!['completed', 'failed', 'unavailable', 'canceled'].includes(i.status)) s.remaining++;
  }
  return s;
}

/** Overall batch progress: finished items plus real in-flight progress. Null when nothing has started. */
export function overallProgress(items: QueueItem[]): number | null {
  if (!items.length) return null;
  let done = 0;
  let started = false;
  for (const i of items) {
    if (i.status === 'completed') {
      done += 1;
      started = true;
    } else if (i.progress !== null && ACTIVE_STATUSES.includes(i.status)) {
      done += i.progress;
      started = true;
    }
  }
  return started ? done / items.length : null;
}
