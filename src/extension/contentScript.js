// Injected on demand (chrome.scripting) into the active tab. Extracts the
// page's readable text so the agent can analyze the ToS the user is actually
// looking at, instead of requiring copy-paste.

import { MSG } from './messages';

const EXCLUDED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG', 'CANVAS',
  'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'BUTTON', 'SELECT',
]);

function extractText(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || EXCLUDED_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      const style = window.getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden') return NodeFilter.FILTER_REJECT;
      return node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  const blocks = [];
  let node;
  while ((node = walker.nextNode())) {
    blocks.push(node.textContent.trim());
  }
  return blocks.join('\n');
}

function extractPage() {
  // Prefer semantic main-content containers; fall back to the whole body.
  const root =
    document.querySelector('main') ||
    document.querySelector('article') ||
    document.querySelector('[role="main"]') ||
    document.body;

  const text = extractText(root).replace(/\n{3,}/g, '\n\n');
  return {
    title: document.title || '',
    url: window.location.href,
    text,
  };
}

// Idempotency guard: the background injects this file before messaging, which
// can happen more than once per page.
if (!window.__legalLensContentScriptLoaded) {
  window.__legalLensContentScriptLoaded = true;
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === MSG.EXTRACT_PAGE_TEXT) {
      sendResponse(extractPage());
    }
    return false;
  });
}
