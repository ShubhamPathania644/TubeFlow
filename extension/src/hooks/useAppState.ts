import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, ITEM_DEFAULTS, STORAGE_KEYS, type PersistedState, type QueueItem } from '../types/models.ts';

function fromRaw(raw: Record<string, unknown>): PersistedState {
  return {
    items: ((raw[STORAGE_KEYS.items] as QueueItem[] | undefined) ?? []).map((i) => ({ ...ITEM_DEFAULTS, ...i })),
    batches: (raw[STORAGE_KEYS.batches] as PersistedState['batches']) ?? [],
    history: (raw[STORAGE_KEYS.history] as PersistedState['history']) ?? [],
    settings: { ...DEFAULT_SETTINGS, ...((raw[STORAGE_KEYS.settings] as object | undefined) ?? {}) },
  };
}

export async function readAppState(): Promise<PersistedState> {
  return fromRaw(await chrome.storage.local.get(Object.values(STORAGE_KEYS)));
}

/** Live view of persisted state. Reads storage directly; the background is the only writer. */
export function useAppState(initial: PersistedState | null = null): PersistedState | null {
  const [state, setState] = useState<PersistedState | null>(initial);
  useEffect(() => {
    let alive = true;
    void readAppState().then((s) => alive && setState(s));
    const keyToField = Object.fromEntries(Object.entries(STORAGE_KEYS).map(([f, k]) => [k, f])) as Record<string, keyof PersistedState>;
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return;
      setState((prev) => {
        if (!prev) return prev;
        let next = prev;
        for (const [k, c] of Object.entries(changes)) {
          const field = keyToField[k];
          if (!field) continue;
          const value =
            field === 'settings'
              ? { ...DEFAULT_SETTINGS, ...(c.newValue ?? {}) }
              : field === 'items'
                ? ((c.newValue as QueueItem[] | undefined) ?? []).map((i) => ({ ...ITEM_DEFAULTS, ...i }))
                : (c.newValue ?? []);
          next = { ...next, [field]: value };
        }
        return next;
      });
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);
  return state;
}
