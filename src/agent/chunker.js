// Splits a legal document into addressable sections the agent can navigate.
// Heading-aware first (numbered clauses, ALL-CAPS titles, markdown headings),
// falling back to size-bounded paragraph groups for unstructured text.

const MAX_SECTION_CHARS = 6000;
const TARGET_FALLBACK_CHARS = 3000;

const HEADING_PATTERNS = [
  /^#{1,4}\s+\S/, // markdown heading
  /^(?:section|article|clause|part)\s+[\dIVXLC]+[.:)\s]/i, // "Section 4:", "Article IV."
  /^\d{1,2}(?:\.\d{1,2})*[.):]\s+\S/, // "1.", "4.2)", "10:"
];

function isHeadingLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 90) return false;
  if (HEADING_PATTERNS.some((re) => re.test(trimmed))) return true;
  // Short ALL-CAPS line that isn't a sentence, e.g. "LIMITATION OF LIABILITY"
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  if (
    letters.length >= 4 &&
    trimmed === trimmed.toUpperCase() &&
    !/[.!?]$/.test(trimmed) &&
    trimmed.split(/\s+/).length <= 10
  ) {
    return true;
  }
  return false;
}

function countWords(text) {
  const matches = text.trim().match(/\S+/g);
  return matches ? matches.length : 0;
}

function makeSection(id, title, text) {
  const body = text.trim();
  return {
    id: `s${id}`,
    title: title.trim() || `Section ${id}`,
    text: body,
    wordCount: countWords(body),
    preview: body.replace(/\s+/g, ' ').slice(0, 140),
  };
}

// Splits an oversized block into roughly even paragraph groups.
function splitLargeBlock(title, text) {
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim());
  const groups = [];
  let current = [];
  let currentLen = 0;
  for (const p of paragraphs) {
    if (currentLen > 0 && currentLen + p.length > TARGET_FALLBACK_CHARS) {
      groups.push(current.join('\n\n'));
      current = [];
      currentLen = 0;
    }
    // A single paragraph longer than the cap gets hard-split on sentence-ish boundaries.
    if (p.length > MAX_SECTION_CHARS) {
      const pieces = p.match(new RegExp(`[\\s\\S]{1,${TARGET_FALLBACK_CHARS}}(?:[.!?]|$)`, 'g')) || [p];
      for (const piece of pieces) groups.push(piece);
      continue;
    }
    current.push(p);
    currentLen += p.length;
  }
  if (current.length) groups.push(current.join('\n\n'));
  return groups.map((g, i) => ({
    title: groups.length > 1 ? `${title} (part ${i + 1})` : title,
    text: g,
  }));
}

/**
 * @param rawText   the document to segment
 * @param idOffset  number of sections already in play, so a document fetched
 *                  mid-analysis continues the id sequence instead of colliding
 *                  with the sections the model has already read.
 */
export function segmentDocument(rawText, { idOffset = 0 } = {}) {
  const text = (rawText || '').replace(/\r\n/g, '\n').trim();
  if (!text) return [];

  const lines = text.split('\n');
  const blocks = [];
  let currentTitle = 'Introduction';
  let currentLines = [];

  for (const line of lines) {
    if (isHeadingLine(line)) {
      if (currentLines.join('').trim()) {
        blocks.push({ title: currentTitle, text: currentLines.join('\n') });
      }
      currentTitle = line.replace(/^#+\s*/, '').trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  if (currentLines.join('').trim()) {
    blocks.push({ title: currentTitle, text: currentLines.join('\n') });
  }

  // Unstructured document: one giant block → paragraph-group fallback.
  const structured = blocks.length > 1;
  const expanded = [];
  for (const block of blocks) {
    if (block.text.length > MAX_SECTION_CHARS || !structured) {
      expanded.push(...splitLargeBlock(block.title, block.text));
    } else {
      expanded.push(block);
    }
  }

  return expanded
    .filter((b) => b.text.trim())
    .map((b, i) => makeSection(idOffset + i + 1, b.title, b.text));
}

export function documentStats(sections) {
  return {
    sectionCount: sections.length,
    wordCount: sections.reduce((sum, s) => sum + s.wordCount, 0),
  };
}
