/** Typed wrappers around runtime messaging to the background service worker. */
import type { ResultMap } from '@tubeflow/shared';
import type { BackgroundToUi, CallableRequest, CallResult, HelperStatus, UiToBackground } from '../types/messages.ts';

function send<T>(msg: UiToBackground): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

export const backgroundApi = {
  getHelperStatus: () => send<HelperStatus>({ kind: 'helper:getStatus' }),
  connectHelper: () => send<HelperStatus>({ kind: 'helper:connect' }),
  disconnectHelper: () => send<HelperStatus>({ kind: 'helper:disconnect' }),
  call: <K extends CallableRequest['type']>(request: Extract<CallableRequest, { type: K }>) =>
    send<CallResult<K & keyof ResultMap>>({ kind: 'helper:call', request }),
  onHelperStatus(cb: (s: HelperStatus) => void) {
    const l = (m: BackgroundToUi) => {
      if (m?.kind === 'helper:status') cb(m.status);
    };
    chrome.runtime.onMessage.addListener(l);
    return () => chrome.runtime.onMessage.removeListener(l);
  },
};
