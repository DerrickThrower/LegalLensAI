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
  EXTRACT_PAGE_TEXT: 'EXTRACT_PAGE_TEXT', // → { title, url, text }
};

// chrome.storage.session key holding the most recent completed analysis.
export const LAST_RESULT_KEY = 'lastAnalysisResult';
