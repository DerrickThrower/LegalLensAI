import { selectLegalLinks, MAX_LINKED_DOCUMENTS } from '../links';

const PAGE = 'https://example.com/legal/terms';

const link = (href, label) => ({ href, label });

describe('selectLegalLinks', () => {
  test('keeps same-origin links that look like legal documents', () => {
    const selected = selectLegalLinks(
      [
        link('/legal/privacy', 'Privacy Policy'),
        link('/legal/cookies', 'Cookie Policy'),
        link('/pricing', 'Pricing'),
        link('/blog/post', 'Read our blog'),
      ],
      PAGE
    );
    expect(selected.map((s) => s.label)).toEqual(['Privacy Policy', 'Cookie Policy']);
    expect(selected[0].url).toBe('https://example.com/legal/privacy');
  });

  test('matches on the path when the anchor text is uninformative', () => {
    const selected = selectLegalLinks([link('/legal/privacy-policy', 'Learn more')], PAGE);
    expect(selected).toHaveLength(1);
  });

  test('drops cross-origin links, which we deliberately cannot fetch', () => {
    const selected = selectLegalLinks(
      [
        link('https://cdn.other.com/privacy', 'Privacy Policy'),
        link('https://example.com/legal/privacy', 'Privacy Policy'),
      ],
      PAGE
    );
    expect(selected).toHaveLength(1);
    expect(selected[0].url).toContain('example.com');
  });

  test('drops non-http schemes', () => {
    const selected = selectLegalLinks(
      [link('mailto:legal@example.com', 'Legal team'), link('javascript:void(0)', 'Privacy Policy')],
      PAGE
    );
    expect(selected).toEqual([]);
  });

  test('ignores the page itself and in-page anchors', () => {
    const selected = selectLegalLinks(
      [link('#privacy', 'Privacy'), link('/legal/terms', 'Terms'), link('/legal/terms#top', 'Terms again')],
      PAGE
    );
    expect(selected).toEqual([]);
  });

  test('deduplicates links that differ only by fragment', () => {
    const selected = selectLegalLinks(
      [link('/legal/privacy#a', 'Privacy'), link('/legal/privacy#b', 'Privacy Policy')],
      PAGE
    );
    expect(selected).toHaveLength(1);
  });

  test('skips cookie-banner controls that match on keyword alone', () => {
    const selected = selectLegalLinks(
      [link('/legal/x', 'Cookie settings'), link('/legal/y', 'Manage cookies')],
      PAGE
    );
    expect(selected).toEqual([]);
  });

  test('caps the number of candidates', () => {
    const many = Array.from({ length: 30 }, (_, i) => link(`/legal/policy-${i}`, `Policy ${i}`));
    expect(selectLegalLinks(many, PAGE)).toHaveLength(MAX_LINKED_DOCUMENTS);
  });

  test('tolerates malformed input', () => {
    expect(selectLegalLinks(null, PAGE)).toEqual([]);
    expect(selectLegalLinks([link(null, 'Privacy'), {}], PAGE)).toEqual([]);
    expect(selectLegalLinks([link('/legal/privacy', 'Privacy')], 'not a url')).toEqual([]);
  });
});
