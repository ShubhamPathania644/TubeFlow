import type { BackgroundToUi, UiToBackground } from '../types/messages.ts';
import { HelperClient } from './helperClient.ts';

const helper = new HelperClient((status) => {
  const msg: BackgroundToUi = { kind: 'helper:status', status };
  // No listener (no UI open) is normal; ignore that rejection.
  chrome.runtime.sendMessage(msg).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg: UiToBackground, sender, sendResponse) => {
  // Only accept messages from this extension's own pages.
  if (sender.id !== chrome.runtime.id || sender.tab?.url?.startsWith('http')) return false;

  switch (msg?.kind) {
    case 'helper:getStatus':
      sendResponse(helper.status);
      return false;
    case 'helper:connect':
      helper.connect().then(sendResponse);
      return true;
    case 'helper:disconnect':
      helper.disconnect();
      sendResponse(helper.status);
      return false;
    case 'helper:call':
      helper.call(msg.request).then(sendResponse);
      return true;
    default:
      return false;
  }
});

chrome.action.setBadgeBackgroundColor({ color: '#0A84FF' }).catch(() => {});
