/**
 * Persisted state, owned by the service worker. All writes go through `update`, which runs
 * mutations one at a time so concurrent messages can't lose each other's changes.
 * Pages read the same keys from chrome.storage.local and subscribe to onChanged.
 */
import { DEFAULT_SETTINGS, ITEM_DEFAULTS, STORAGE_KEYS, type PersistedState, type QueueItem } from '../types/models.ts';

export interface StorageArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export class Store {
  private state: PersistedState | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly area: StorageArea) {}

  async load(): Promise<PersistedState> {
    if (this.state) return this.state;
    const raw = await this.area.get(Object.values(STORAGE_KEYS));
    this.state = {
      items: Array.isArray(raw[STORAGE_KEYS.items]) ? (raw[STORAGE_KEYS.items] as QueueItem[]).map((i) => ({ ...ITEM_DEFAULTS, ...i })) : [],
      batches: Array.isArray(raw[STORAGE_KEYS.batches]) ? (raw[STORAGE_KEYS.batches] as PersistedState['batches']) : [],
      history: Array.isArray(raw[STORAGE_KEYS.history]) ? (raw[STORAGE_KEYS.history] as PersistedState['history']) : [],
      settings: { ...DEFAULT_SETTINGS, ...((raw[STORAGE_KEYS.settings] as object | undefined) ?? {}) },
    };
    return this.state;
  }

  /** Last loaded state without waiting for pending writes (for synchronous checks). */
  peek(): PersistedState | null {
    return this.state;
  }

  async get(): Promise<PersistedState> {
    await this.chain.catch(() => {});
    return this.load();
  }

  /**
   * Apply `fn` to a snapshot of the state. `fn` returns the keys it replaced (immutably) and an
   * arbitrary result; only those keys are written.
   */
  update<R>(fn: (s: PersistedState) => { next: Partial<PersistedState>; result: R }): Promise<R> {
    const run = async () => {
      const s = await this.load();
      const { next, result } = fn(s);
      const keys = Object.keys(next) as (keyof PersistedState)[];
      if (keys.length) {
        this.state = { ...s, ...next };
        await this.area.set(Object.fromEntries(keys.map((k) => [STORAGE_KEYS[k], next[k]])));
      }
      return result;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }
}
