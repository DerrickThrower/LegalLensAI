import { segmentDocument, documentStats } from '../chunker';

const STRUCTURED_DOC = `TERMS OF SERVICE

Welcome to our service. By using it you agree to these terms.

1. PRIVACY AND DATA
We collect your personal information including location and contacts.
We may share this data with third-party advertisers.

2. CONTENT LICENSE
You grant us a perpetual, irrevocable, worldwide license to use any content you upload.

LIMITATION OF LIABILITY
We are not liable for any damages whatsoever arising from your use of the service.`;

describe('segmentDocument', () => {
  test('splits a structured document on headings', () => {
    const sections = segmentDocument(STRUCTURED_DOC);
    expect(sections.length).toBeGreaterThanOrEqual(3);
    const titles = sections.map((s) => s.title);
    expect(titles).toEqual(expect.arrayContaining(['1. PRIVACY AND DATA', 'LIMITATION OF LIABILITY']));
  });

  test('assigns unique ids and previews', () => {
    const sections = segmentDocument(STRUCTURED_DOC);
    const ids = sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of sections) {
      expect(s.preview.length).toBeLessThanOrEqual(140);
      expect(s.wordCount).toBeGreaterThan(0);
    }
  });

  test('falls back to paragraph groups for unstructured text', () => {
    const paragraph = 'This agreement governs your use of the service and binds you to its terms. ';
    const unstructured = Array.from({ length: 40 }, () => paragraph.repeat(8)).join('\n\n');
    const sections = segmentDocument(unstructured);
    expect(sections.length).toBeGreaterThan(1);
    for (const s of sections) {
      expect(s.text.length).toBeLessThanOrEqual(6000);
    }
  });

  test('handles empty input', () => {
    expect(segmentDocument('')).toEqual([]);
    expect(segmentDocument(null)).toEqual([]);
  });

  test('documentStats sums words', () => {
    const sections = segmentDocument(STRUCTURED_DOC);
    const stats = documentStats(sections);
    expect(stats.sectionCount).toBe(sections.length);
    expect(stats.wordCount).toBeGreaterThan(50);
  });
});
