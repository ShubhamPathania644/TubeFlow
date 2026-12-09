import { describe, expect, it } from 'vitest';
import { Store, type StorageArea } from '../src/background/store.ts';
import { STORAGE_KEYS } from '../src/types/models.ts';

function memoryArea(delayMs = 0): StorageArea & { data: Record<string, unknown>; writes: string[][] } {
  const data: Record<string, unknown> = {};
  const writes: string[][] = [];
  return {
    data,
    writes,
    async get(keys) {
      return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));
    },
    async set(items) {
      await new Promise((r) => setTimeout(r, delayMs));
      writes.push(Object.keys(items));
      Object.assign(data, structuredClone(items));
    },
  };
}

describe('Store', () => {
  it('serializes concurrent updates so none are lost', async () => {
    const area = memoryArea(5);
    const store = new Store(area);
    await Promise.all(
      Array.from({ length: 20 }, (_, n) =>
        store.update((s) => ({ next: { history: [...s.history, { id: String(n) } as never] }, result: null })),
      ),
    );
    expect((area.data[STORAGE_KEYS.history] as unknown[]).length).toBe(20);
  });

  it('writes only the keys that changed', async () => {
    const area = memoryArea();
    const store = new Store(area);
    await store.update((s) => ({ next: { settings: { ...s.settings, maxConcurrent: 3 } }, result: null }));
    await store.update(() => ({ next: {}, result: null }));
    expect(area.writes).toEqual([[STORAGE_KEYS.settings]]);
  });

  it('survives a failing mutation and keeps going', async () => {
    const store = new Store(memoryArea());
    await expect(store.update(() => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(store.update((s) => ({ next: {}, result: s.items.length }))).resolves.toBe(0);
  });

  it('merges stored settings over defaults (forward-compatible with new settings)', async () => {
    const area = memoryArea();
    area.data[STORAGE_KEYS.settings] = { theme: 'dark' };
    const s = await new Store(area).get();
    expect(s.settings).toMatchObject({ theme: 'dark', maxConcurrent: 2 });
  });
});
