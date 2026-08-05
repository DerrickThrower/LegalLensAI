// Message contracts shared by the popup, background service worker, and
// content script. All cross-context communication goes through these
// constants — never raw string literals.

export const ANALYSIS_PORT = 'legal-lens-analysis';

export const MSG = {
  // popup → background (over the analysis port)
  START_ANALYSIS: 'START_ANALYSIS', // { mode: 'page' | 'text', text? }

  // background → popup (over the analysis port)
  PROGRESS: 'PROGRESS', // { phase, detail }
  COMPLETE: 'COMPLETE', // { report }
  ERROR: 'ERROR', // { message, code }

  // background → content script (tab message)
  EXTRACT_PAGE_TEXT: 'EXTRACT_PAGE_TEXT', // → { title, url, text, links }
  // Fetching runs in the content script, not the worker: the page context can
  // read same-origin URLs with no host permission at all, and it has a DOM for
  // parsing the response.
  FETCH_LINKED_DOCUMENT: 'FETCH_LINKED_DOCUMENT', // { url } → { title, url, text } | { error }
};

// chrome.storage.session key holding the most recent completed analysis.
export const LAST_RESULT_KEY = 'lastAnalysisResult';
