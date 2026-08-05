// Injected on demand (chrome.scripting) into the active tab. Two jobs:
//   1. extract the page's readable text, so the agent can analyze the ToS the
//      user is actually looking at instead of requiring copy-paste;
//   2. fetch and parse same-origin companion documents (privacy policy, cookie
//      policy) on the agent's request.
//
// (2) lives here rather than in the service worker on purpose: the page
// context can read same-origin URLs with no host permission, and it has a DOM,
// so fetched documents go through exactly the same extraction path as the
// page itself. A worker has neither.

import { MSG } from './messages';
import { selectLegalLinks } from './links';

const EXCLUDED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG', 'CANVAS',
  'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'BUTTON', 'SELECT',
]);

// Guards against a linked "document" that turns out to be a 40 MB asset.
const MAX_FETCH_CHARS = 2_000_000;

function extractText(root, { checkVisibility = true } = {}) {
  const ownerDocument = root.ownerDocument || document;
  const walker = ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || EXCLUDED_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      // A document parsed by DOMParser is not rendered, so computed styles are
      // meaningless there — skip the check rather than reject everything.
      if (checkVisibility) {
        const style = window.getComputedStyle(parent);
        if (style.display === 'none' || style.visibility === 'hidden') return NodeFilter.FILTER_REJECT;
      }
      return node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  const blocks = [];
  let node;
  while ((node = walker.nextNode())) {
    blocks.push(node.textContent.trim());
  }
  return blocks.join('\n').replace(/\n{3,}/g, '\n\n');
}

// Prefer semantic main-content containers; fall back to the whole body.
function mainContentRoot(doc) {
  return (
    doc.querySelector('main') ||
    doc.querySelector('article') ||
    doc.querySelector('[role="main"]') ||
    doc.body
  );
}

function collectLinks() {
  const anchors = [...document.querySelectorAll('a[href]')].map((a) => ({
    href: a.getAttribute('href'),
    label: a.textContent || '',
  }));
  return selectLegalLinks(anchors, window.location.href);
}

function extractPage() {
  return {
    title: document.title || '',
    url: window.location.href,
    text: extractText(mainContentRoot(document)),
    links: collectLinks(),
  };
}

async function fetchLinkedDocument(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl, window.location.href);
  } catch {
    return { error: `"${rawUrl}" is not a valid URL.` };
  }
  if (url.origin !== window.location.origin) {
    return { error: 'Only documents on the same site can be fetched.' };
  }

  let response;
  try {
    response = await fetch(url.href, { credentials: 'same-origin', redirect: 'follow' });
  } catch (err) {
    return { error: `Could not fetch the document: ${err.message}` };
  }
  if (!response.ok) return { error: `The site returned HTTP ${response.status} for that document.` };

  const contentType = response.headers.get('content-type') || '';
  if (!/text\/html|text\/plain|application\/xhtml/i.test(contentType)) {
    return { error: `That link is not a readable document (content-type: ${contentType || 'unknown'}).` };
  }

  const body = await response.text();
  if (body.length > MAX_FETCH_CHARS) {
    return { error: 'That document is too large to analyze.' };
  }

  if (/text\/plain/i.test(contentType)) {
    return { title: url.pathname, url: url.href, text: body.trim() };
  }

  const parsed = new DOMParser().parseFromString(body, 'text/html');
  return {
    title: (parsed.title || '').trim() || url.pathname,
    url: url.href,
    text: extractText(mainContentRoot(parsed), { checkVisibility: false }),
  };
}

// Idempotency guard: the background injects this file before messaging, which
// can happen more than once per page.
if (!window.__legalLensContentScriptLoaded) {
  window.__legalLensContentScriptLoaded = true;
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === MSG.EXTRACT_PAGE_TEXT) {
      sendResponse(extractPage());
      return false;
    }
    if (message?.type === MSG.FETCH_LINKED_DOCUMENT) {
      // Returning true keeps the channel open for the async sendResponse.
      fetchLinkedDocument(message.url)
        .then(sendResponse)
        .catch((err) => sendResponse({ error: err.message }));
      return true;
    }
    return false;
  });
}
