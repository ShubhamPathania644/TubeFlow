/** Typed request/response wrapper for the background service worker. */
import type { BackgroundEvent, CallableRequest, Envelope, HelperStatus, UiRequest, UiResponses } from '../types/messages.ts';

export async function request<K extends UiRequest['kind']>(msg: Extract<UiRequest, { kind: K }>): Promise<UiResponses[K]> {
  const env = (await chrome.runtime.sendMessage(msg)) as Envelope<UiResponses[K]> | undefined;
  if (!env) throw new Error('The extension background is not responding. Reload the extension.');
  if (!env.ok) throw new Error(env.error);
  return env.value;
}

export const backgroundApi = {
  getHelperStatus: () => request({ kind: 'helper:getStatus' }),
  connectHelper: () => request({ kind: 'helper:connect' }),
  disconnectHelper: () => request({ kind: 'helper:disconnect' }),
  call: (req: CallableRequest) => request({ kind: 'helper:call', request: req }),
  onHelperStatus(cb: (s: HelperStatus) => void) {
    const l = (m: BackgroundEvent) => {
      if (m?.kind === 'helper:status') cb(m.status);
    };
    chrome.runtime.onMessage.addListener(l);
    return () => chrome.runtime.onMessage.removeListener(l);
  },
};
