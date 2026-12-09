import { ACTIVE_STATUSES } from '../types/models.ts';
import type { BackgroundEvent, Envelope, UiRequest, UiResponses } from '../types/messages.ts';
import { HelperClient } from './helperClient.ts';
import { MetadataWorker } from './metadata.ts';
import * as ops from './queueOps.ts';
import { Store } from './store.ts';

const store = new Store(chrome.storage.local);
const ctx = () => ({ now: Date.now(), newId: () => crypto.randomUUID() });

const helper = new HelperClient((status) => {
  const msg: BackgroundEvent = { kind: 'helper:status', status };
  chrome.runtime.sendMessage(msg).catch(() => {}); // no open page is normal
  if (status.state === 'connected') metadata.kick();
});
const metadata = new MetadataWorker(store, helper);

type Handlers = { [K in UiRequest['kind']]: (msg: Extract<UiRequest, { kind: K }>) => Promise<UiResponses[K]> | UiResponses[K] };

const handlers: Handlers = {
  'helper:getStatus': () => helper.status,
  'helper:connect': () => helper.connect(),
  'helper:disconnect': () => {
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
  'queue:remove': (m) => store.update((s) => ops.removeItems(s, m.ids)),
  'queue:setOutput': (m) => store.update((s) => ops.setOutput(s, m.ids, m.output, ctx())),
  'queue:retry': async (m) => {
    const r = await store.update((s) => ops.retryItems(s, m.ids, ctx()));
    metadata.kick();
    return r;
  },
  'queue:clearFinished': () => store.update((s) => ops.clearFinished(s)),
  'batch:remove': (m) => store.update((s) => ops.removeBatch(s, m.id, m.removeItems)),
  'settings:update': (m) => store.update((s) => ops.updateSettings(s, m.patch)),
  'history:clear': () => store.update((s) => ops.clearHistory(s)),
  'history:remove': (m) => store.update((s) => ops.removeHistory(s, m.ids)),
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

// Toolbar badge: items still to do (not finished, not unavailable).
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

// Resume metadata lookups interrupted by a service-worker shutdown.
void refreshBadge();
metadata.kick();
