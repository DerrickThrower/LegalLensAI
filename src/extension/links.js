// Selects which of a page's links look like companion legal documents worth
// pulling into an analysis (a ToS that incorporates a separate privacy policy
// by reference is the common case).
//
// Pure and DOM-free so it can be unit tested in node; the content script does
// the querySelectorAll and hands the results here.

const LEGAL_TERM = /(terms|privacy|policy|policies|cookie|eula|legal|agreement|conditions|disclaimer|acceptable[- ]?use|data[- ]?protection|gdpr|ccpa)/i;

// Link text that matches LEGAL_TERM but never points at a real policy.
const NOISE = /(cookie settings|cookie preferences|manage cookies|privacy settings|do not sell)/i;

export const MAX_LINKED_DOCUMENTS = 8;

function normalize(rawUrl, baseUrl) {
  // `new URL(null, base)` does not throw — it resolves to "<base>/null",
  // because null stringifies. Reject non-strings before they become a
  // plausible-looking url.
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let url;
  try {
    url = new URL(rawUrl, baseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // Fragments point back into the same document; strip them so "#privacy" on
  // the current page isn't mistaken for a separate document.
  url.hash = '';
  return url;
}

/**
 * @param candidates [{ href, label }] — raw hrefs and their anchor text
 * @param pageUrl    the document being analyzed
 * @returns [{ url, label }] deduped, same-origin, capped
 */
export function selectLegalLinks(candidates, pageUrl, { max = MAX_LINKED_DOCUMENTS } = {}) {
  const base = normalize(pageUrl, pageUrl);
  if (!base) return [];

  const seen = new Set([base.href]);
  const selected = [];

  for (const candidate of candidates || []) {
    if (selected.length >= max) break;

    const url = normalize(candidate?.href, base.href);
    if (!url) continue;

    // Same-origin only. Fetching other origins would require broad
    // host_permissions, which triggers extended Chrome Web Store review and a
    // scary install prompt — not worth it for the marginal coverage. The
    // content script can fetch same-origin from the page context with no
    // extra permission at all.
    if (url.origin !== base.origin) continue;
    if (seen.has(url.href)) continue;

    const label = String(candidate?.label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (NOISE.test(label)) continue;
    if (!LEGAL_TERM.test(label) && !LEGAL_TERM.test(url.pathname)) continue;

    seen.add(url.href);
    selected.push({ url: url.href, label: label || url.pathname });
  }

  return selected;
}
