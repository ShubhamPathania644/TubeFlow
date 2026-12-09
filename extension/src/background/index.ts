import { ACTIVE_STATUSES } from '../types/models.ts';
import type { BackgroundEvent, Envelope, UiRequest, UiResponses } from '../types/messages.ts';
import { HelperClient } from './helperClient.ts';
import { JobRunner } from './jobs.ts';
import { MetadataWorker } from './metadata.ts';
import * as ops from './queueOps.ts';
import { Store } from './store.ts';

const store = new Store(chrome.storage.local);
const ctx = () => ({ now: Date.now(), newId: () => crypto.randomUUID() });

const helper = new HelperClient(
  (status) => {
    const msg: BackgroundEvent = { kind: 'helper:status', status };
    chrome.runtime.sendMessage(msg).catch(() => {}); // no open page is normal
    jobs.onHelperStatus(status);
    if (status.state === 'connected') metadata.kick();
  },
  (event) => jobs.onEvent(event),
  () => jobs.isBusy(),
);
const jobs = new JobRunner(store, helper);
const metadata = new MetadataWorker(store, helper, () => void jobs.pump());

type Handlers = { [K in UiRequest['kind']]: (msg: Extract<UiRequest, { kind: K }>) => Promise<UiResponses[K]> | UiResponses[K] };

/** Job ids that disappear in an update (item removed, output changed) have partial files to discard. */
async function withDiscard<R>(fn: () => Promise<R>): Promise<R> {
  const before = new Set((await store.get()).items.flatMap((i) => (i.jobId && i.status !== 'completed' ? [i.jobId] : [])));
  const r = await fn();
  const after = new Set((await store.get()).items.flatMap((i) => (i.jobId ? [i.jobId] : [])));
  void jobs.discardJobs([...before].filter((id) => !after.has(id)));
  return r;
}

const handlers: Handlers = {
  'helper:getStatus': () => helper.status,
  'helper:connect': () => helper.connect(),
  'helper:disconnect': () => {
    if (jobs.isBusy()) throw new Error('Downloads are running. Pause or cancel them before disconnecting the helper.');
    helper.disconnect();
    return helper.status;
  },
  'helper:call': (m) => helper.call(m.request),
  'queue:addUrls': async (m) => {
    const r = await store.update((s) => ops.addUrls(s, m.urls, m.output, ctx()));
    metadata.kick();
    return r;
  },
  'queue:addPlaylist': async (m) => {
    const r = await store.update((s) => ops.addPlaylist(s, m.playlist, m.entries, m.output, ctx()));
    metadata.kick();
    return r;
  },
  'queue:remove': (m) => withDiscard(() => store.update((s) => ops.removeItems(s, m.ids))),
  'queue:setOutput': (m) => withDiscard(() => store.update((s) => ops.setOutput(s, m.ids, m.output, ctx()))),
  'queue:retry': async (m) => {
    const r = await store.update((s) => ops.retryItems(s, m.ids, ctx()));
    metadata.kick();
    void jobs.pump();
    return r;
  },
  'queue:clearFinished': () => store.update((s) => ops.clearFinished(s)),
  'batch:remove': (m) => withDiscard(() => store.update((s) => ops.removeBatch(s, m.id, m.removeItems))),
  'settings:update': async (m) => {
    const r = await store.update((s) => ops.updateSettings(s, m.patch));
    if (m.patch.maxConcurrent !== undefined) void jobs.pump();
    return r;
  },
  'history:clear': () => store.update((s) => ops.clearHistory(s)),
  'history:remove': (m) => store.update((s) => ops.removeHistory(s, m.ids)),
  'jobs:start': (m) => jobs.start(m.ids),
  'jobs:pause': (m) => jobs.pause(m.ids),
  'jobs:cancel': (m) => jobs.cancel(m.ids),
  'jobs:retryUrl': async (m) => {
    let item = (await store.get()).items.find((i) => i.url === m.url);
    let added = false;
    if (!item) {
      const r = await store.update((s) => ops.addUrls(s, [m.url], undefined, ctx()));
      added = r.added.length > 0;
      metadata.kick();
      item = (await store.get()).items.find((i) => i.id === r.added[0]);
    }
    if (!item) return { queued: false, added };
    const r = await jobs.start([item.id]);
    return { queued: r.queued > 0, added };
  },
};

chrome.runtime.onMessage.addListener((msg: UiRequest, sender, sendResponse) => {
  // Only this extension's own pages may drive the background.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`)) return false;
  const handler = handlers[msg?.kind] as ((m: UiRequest) => unknown) | undefined;
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(msg))
    .then(
      (value) => sendResponse({ ok: true, value } satisfies Envelope<unknown>),
      (e: unknown) => {
        console.error('[TubeFlow]', msg.kind, e);
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies Envelope<unknown>);
      },
    );
  return true;
});

// Toolbar badge: items waiting or in progress.
async function refreshBadge() {
  const { items } = await store.get();
  const n = items.filter((i) => i.status === 'ready' || i.status === 'loading' || ACTIVE_STATUSES.includes(i.status)).length;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'tf.items' in changes) void refreshBadge();
});
chrome.action.setBadgeBackgroundColor({ color: '#0A84FF' }).catch(() => {});
chrome.action.setBadgeTextColor?.({ color: '#FFFFFF' }).catch(() => {});

// Startup: anything that was running belonged to the previous worker's helper; make it resumable,
// resume queued work, and finish interrupted metadata lookups.
void jobs.recoverAfterRestart().then(refreshBadge);
metadata.kick();
