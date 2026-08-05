// MV3 service worker: owns the analysis lifecycle so long-running agent runs
// survive independent of popup React state. The popup talks to it over a
// long-lived Port (progress streaming); completed reports are persisted to
// chrome.storage.session so the Results view can recover them after the popup
// re-opens.

import { runAnalysis, AnalysisError } from '../agent/orchestrator';
import { createProvider } from '../llm';
import { getSettings } from '../storage/settings';
import { ANALYSIS_PORT, MSG, LAST_RESULT_KEY } from './messages';

const MIN_PAGE_TEXT_CHARS = 200;

// Chrome refuses to inject content scripts into these, so catch them up front
// and explain why rather than surfacing an opaque injection failure.
const BLOCKED_SCHEMES = /^(chrome|chrome-extension|chrome-untrusted|edge|about|devtools|view-source|data|blob|file):/i;
const BLOCKED_HOSTS = /^https?:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i;

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new AnalysisError('No active tab found.', 'NO_ACTIVE_TAB');
  const url = tab.url || '';
  if (BLOCKED_SCHEMES.test(url) || BLOCKED_HOSTS.test(url)) {
    throw new AnalysisError('This page cannot be analyzed. Open the site with the terms you want reviewed.', 'UNSUPPORTED_PAGE');
  }
  return tab;
}

async function extractFromPage(tabId) {
  const request = { type: MSG.EXTRACT_PAGE_TEXT };
  try {
    return await chrome.tabs.sendMessage(tabId, request);
  } catch {
    // Content script not injected yet — inject and retry.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['dist/contentScript.js'] });
    return chrome.tabs.sendMessage(tabId, request);
  }
}

// Retrieval is delegated to the content script (page context = same-origin
// fetch with no host permission, plus a DOM to parse with). The worker's job
// is to refuse anything the page did not actually link to, so a compromised or
// confused model cannot direct a fetch of its own choosing.
function createDocumentFetcher(tabId, allowedUrls) {
  const allowed = new Set(allowedUrls);
  return async (url) => {
    if (!allowed.has(url)) {
      throw new Error('that url was not linked from the analyzed page');
    }
    return chrome.tabs.sendMessage(tabId, { type: MSG.FETCH_LINKED_DOCUMENT, url });
  };
}

async function resolveInput({ mode, text }) {
  if (mode === 'text') {
    return { text, meta: { source: 'text' } };
  }
  const tab = await getActiveTab();
  const page = await extractFromPage(tab.id);
  if (!page?.text || page.text.trim().length < MIN_PAGE_TEXT_CHARS) {
    throw new AnalysisError(
      'Could not find enough readable text on this page. Try opening the full Terms of Service page, or paste the text instead.',
      'PAGE_EXTRACTION_FAILED'
    );
  }
  const linkedDocuments = page.links || [];
  return {
    text: page.text,
    meta: { source: 'page', url: page.url, title: page.title },
    linkedDocuments,
    fetchDocument: createDocumentFetcher(tab.id, linkedDocuments.map((doc) => doc.url)),
  };
}

async function handleAnalysis(port, payload) {
  const post = (message) => {
    try {
      port.postMessage(message);
    } catch {
      // Popup closed; keep running so the result still lands in storage.
    }
  };

  try {
    const settings = await getSettings();
    if (!settings.apiKey) {
      throw new AnalysisError('No API key configured. Open the extension settings to add one.', 'NO_API_KEY');
    }

    post({ type: MSG.PROGRESS, phase: 'extracting', detail: 'Collecting document text' });
    const { text, meta, linkedDocuments, fetchDocument } = await resolveInput(payload);

    const provider = createProvider(settings);
    const report = await runAnalysis({
      text,
      meta: { ...meta, model: settings.model },
      provider,
      linkedDocuments,
      fetchDocument,
      onProgress: ({ phase, detail }) => post({ type: MSG.PROGRESS, phase, detail }),
    });

    await chrome.storage.session.set({ [LAST_RESULT_KEY]: report });
    post({ type: MSG.COMPLETE, report });
  } catch (err) {
    console.error('[LegalLens] analysis failed:', err);
    post({
      type: MSG.ERROR,
      message: err.message || 'Analysis failed unexpectedly.',
      code: err.code || 'ANALYSIS_FAILED',
    });
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== ANALYSIS_PORT) return;
  port.onMessage.addListener((message) => {
    if (message?.type === MSG.START_ANALYSIS) {
      handleAnalysis(port, message.payload || {});
    }
  });
});
