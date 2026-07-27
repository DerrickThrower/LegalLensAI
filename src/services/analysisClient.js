// Popup-side client for the background analysis service. React components use
// only this module — they never touch chrome.* APIs or the agent directly.

import { ANALYSIS_PORT, MSG, LAST_RESULT_KEY } from '../extension/messages';
import { isExtensionContext } from '../storage/settings';

export function startAnalysis({ mode, text }, { onProgress = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    if (!isExtensionContext()) {
      reject(new Error('Analysis requires the extension context. Load the extension in Chrome.'));
      return;
    }

    const port = chrome.runtime.connect({ name: ANALYSIS_PORT });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      port.disconnect();
      fn(value);
    };

    port.onMessage.addListener((message) => {
      switch (message?.type) {
        case MSG.PROGRESS:
          onProgress({ phase: message.phase, detail: message.detail });
          break;
        case MSG.COMPLETE:
          finish(resolve, message.report);
          break;
        case MSG.ERROR: {
          const err = new Error(message.message);
          err.code = message.code;
          finish(reject, err);
          break;
        }
        default:
          break;
      }
    });

    port.onDisconnect.addListener(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Lost connection to the analysis service. Try again.'));
      }
    });

    port.postMessage({ type: MSG.START_ANALYSIS, payload: { mode, text } });
  });
}

export async function getLastResult() {
  if (!isExtensionContext() || !chrome.storage.session) return null;
  const data = await chrome.storage.session.get(LAST_RESULT_KEY);
  return data[LAST_RESULT_KEY] || null;
}

export function openSettings() {
  if (isExtensionContext() && chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  }
}
