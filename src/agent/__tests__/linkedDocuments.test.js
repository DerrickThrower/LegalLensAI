// Covers the capability a single-prompt design cannot replicate: the agent
// discovering, mid-run, that the document it is reading defers to another one,
// and pulling that one in.

import { createToolRegistry } from '../tools';
import { runAnalysis } from '../orchestrator';
import { segmentDocument } from '../chunker';

const TERMS = `TERMS OF SERVICE

1. USE OF SERVICE
You agree to use the service lawfully and to keep your credentials secure.

2. YOUR DATA
We handle personal information as described in our Privacy Policy, which is
incorporated into these terms by reference and forms part of this agreement.`;

const PRIVACY = `PRIVACY POLICY

1. WHAT WE COLLECT
We collect your location, contacts, and browsing history whenever the app runs.

2. WHO WE SHARE IT WITH
We sell your personal information to advertising partners and data brokers,
and we do not offer a way to opt out of this sharing.`;

const LINKS = [{ url: 'https://example.com/privacy', label: 'Privacy Policy' }];

function newRegistry(overrides = {}) {
  return createToolRegistry(segmentDocument(TERMS), {
    linkedDocuments: LINKS,
    fetchDocument: async () => ({ title: 'Privacy Policy', text: PRIVACY }),
    ...overrides,
  });
}

describe('retrieval tools', () => {
  test('are offered only when the host can actually fetch', () => {
    const withFetch = newRegistry().declarations.map((d) => d.name);
    expect(withFetch).toEqual(expect.arrayContaining(['list_linked_documents', 'fetch_linked_document']));

    // Pasted text: no page, no links, so no retrieval tools.
    const pasted = createToolRegistry(segmentDocument(TERMS), {}).declarations.map((d) => d.name);
    expect(pasted).not.toContain('fetch_linked_document');
    expect(pasted).not.toContain('list_linked_documents');

    // A fetcher with nothing to fetch is equally useless.
    const noCandidates = createToolRegistry(segmentDocument(TERMS), {
      fetchDocument: async () => ({}),
      linkedDocuments: [],
    }).declarations.map((d) => d.name);
    expect(noCandidates).not.toContain('fetch_linked_document');
  });

  test('appends the fetched document as readable sections without colliding ids', async () => {
    const registry = newRegistry();
    const before = registry.getSections().length;

    const result = await registry.handlers.fetch_linked_document({ url: LINKS[0].url });

    expect(result.loaded).toBe('Privacy Policy');
    expect(result.added_sections.length).toBeGreaterThan(0);

    const after = registry.getSections();
    expect(after.length).toBeGreaterThan(before);
    expect(new Set(after.map((s) => s.id)).size).toBe(after.length);

    // The new sections are genuinely readable, and carry their provenance.
    const added = result.added_sections[0];
    const read = registry.handlers.read_section({ section_id: added.id });
    expect(read.error).toBeUndefined();
    expect(read.text.length).toBeGreaterThan(0);
    expect(registry.handlers.list_sections().sections.some((s) => s.document === 'Privacy Policy')).toBe(true);
  });

  test('refuses a url the page never linked to', async () => {
    const registry = newRegistry();
    const result = await registry.handlers.fetch_linked_document({ url: 'https://evil.test/steal' });
    expect(result.error).toMatch(/not one of this page's linked documents/);
    expect(registry.getSections()).toHaveLength(segmentDocument(TERMS).length);
  });

  test('refuses to fetch the same document twice', async () => {
    const registry = newRegistry();
    await registry.handlers.fetch_linked_document({ url: LINKS[0].url });
    const second = await registry.handlers.fetch_linked_document({ url: LINKS[0].url });
    expect(second.error).toMatch(/already loaded/);
  });

  test('surfaces a fetch failure as a tool error rather than throwing', async () => {
    const registry = newRegistry({
      fetchDocument: async () => {
        throw new Error('HTTP 403');
      },
    });
    const result = await registry.handlers.fetch_linked_document({ url: LINKS[0].url });
    expect(result.error).toMatch(/HTTP 403/);
  });

  test('rejects an empty document but does not invite a retry loop', async () => {
    const registry = newRegistry({ fetchDocument: async () => ({ title: 'X', text: 'too short' }) });
    expect((await registry.handlers.fetch_linked_document({ url: LINKS[0].url })).error).toMatch(/no readable text/);
    expect((await registry.handlers.fetch_linked_document({ url: LINKS[0].url })).error).toMatch(/already loaded/);
  });

  test('list_linked_documents hides what has already been loaded', async () => {
    const registry = newRegistry();
    expect(registry.handlers.list_linked_documents().documents).toHaveLength(1);
    await registry.handlers.fetch_linked_document({ url: LINKS[0].url });
    const after = registry.handlers.list_linked_documents();
    expect(after.documents).toHaveLength(0);
    expect(after.note).toMatch(/All linked documents/);
  });
});

describe('runAnalysis with linked documents', () => {
  // The model reads the terms, notices the deferral, fetches the policy, and
  // records a finding that exists only in the fetched document.
  const SCRIPT = [
    { text: '', toolCalls: [{ id: '1', name: 'list_sections', args: {} }] },
    { text: '', toolCalls: [{ id: '2', name: 'list_linked_documents', args: {} }] },
    { text: '', toolCalls: [{ id: '3', name: 'fetch_linked_document', args: { url: LINKS[0].url } }] },
    // TERMS segments into s1-s2, so the fetched policy appends as s3-s4; the
    // sell-your-data clause lands in s4.
    { text: '', toolCalls: [{ id: '4', name: 'read_section', args: { section_id: 's4' } }] },
    {
      text: '',
      toolCalls: [
        {
          id: '5',
          name: 'record_finding',
          args: {
            section_id: 's4',
            category: 'data-sharing',
            risk: 'high',
            title: 'Your data is sold',
            explanation: 'The linked privacy policy says your information is sold to data brokers.',
            quote: 'We sell your personal information',
          },
        },
      ],
    },
    {
      text: '',
      toolCalls: [
        {
          id: '6',
          name: 'finalize_report',
          args: { summary: 'The terms defer to a privacy policy that sells your data.', overall_risk: 'high' },
        },
      ],
    },
  ];

  function scriptedProvider(script) {
    const calls = { toolResults: [] };
    let step = 0;
    return {
      calls,
      createSession: () => ({
        async send() {
          return script[step++];
        },
        async sendToolResults(results) {
          calls.toolResults.push(results);
          return script[step++];
        },
      }),
    };
  }

  test('pulls in a referenced policy and reports on both documents', async () => {
    const provider = scriptedProvider(SCRIPT);
    const phases = [];

    const report = await runAnalysis({
      text: TERMS,
      meta: { source: 'page', url: 'https://example.com/terms' },
      provider,
      linkedDocuments: LINKS,
      fetchDocument: async () => ({ title: 'Privacy Policy', text: PRIVACY }),
      onProgress: (p) => phases.push(p.phase),
    });

    expect(phases).toContain('fetching');
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].quote).toBe('We sell your personal information');

    // Both documents are attributed in the report.
    expect(report.meta.documents.map((d) => d.title)).toEqual(
      expect.arrayContaining(['The page being analyzed', 'Privacy Policy'])
    );
    // Section count reflects the grown document set, not the starting one.
    expect(report.meta.sectionCount).toBeGreaterThan(segmentDocument(TERMS).length);

    // The section the finding cites came from the fetched document, appended
    // after the page's own sections rather than overwriting them.
    const fetchResult = provider.calls.toolResults[2][0].output;
    expect(fetchResult.loaded).toBe('Privacy Policy');
    expect(fetchResult.added_sections.map((s) => s.id)).toEqual(['s3', 's4']);
    expect(report.findings[0].sectionId).toBe('s4');
  });

  test('an unavailable linked document does not sink the analysis', async () => {
    const provider = scriptedProvider([
      { text: '', toolCalls: [{ id: '1', name: 'fetch_linked_document', args: { url: LINKS[0].url } }] },
      {
        text: '',
        toolCalls: [
          { id: '2', name: 'finalize_report', args: { summary: 'Analyzed the page only.', overall_risk: 'medium' } },
        ],
      },
    ]);

    const report = await runAnalysis({
      text: TERMS,
      provider,
      linkedDocuments: LINKS,
      fetchDocument: async () => ({ error: 'The site returned HTTP 404 for that document.' }),
    });

    expect(provider.calls.toolResults[0][0].output.error).toMatch(/404/);
    expect(report.summary).toBe('Analyzed the page only.');
  });
});

describe('segmentDocument idOffset', () => {
  test('continues the id sequence so appended documents never collide', () => {
    const first = segmentDocument(TERMS);
    const second = segmentDocument(PRIVACY, { idOffset: first.length });
    const ids = [...first, ...second].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(second[0].id).toBe(`s${first.length + 1}`);
  });
});
