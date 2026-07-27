import { runAnalysis, AnalysisError } from '../orchestrator';

const DOC = `TERMS OF SERVICE

Welcome to the service. These terms bind you when you use it in any way.

1. PRIVACY
We collect and sell your personal data to any interested third parties without notice.

2. ARBITRATION
You waive your right to a jury trial and agree to binding arbitration for all disputes.`;

// Scripted provider: replays a fixed sequence of agent turns, exercising the
// full tool round-trip the way a real model would.
function createScriptedProvider(script) {
  const calls = { sent: [], toolResults: [] };
  let step = 0;
  return {
    calls,
    createSession() {
      return {
        async send(text) {
          calls.sent.push(text);
          return script[step++];
        },
        async sendToolResults(results) {
          calls.toolResults.push(results);
          return script[step++];
        },
      };
    },
  };
}

const HAPPY_SCRIPT = [
  { text: '', toolCalls: [{ id: '1', name: 'list_sections', args: {} }] },
  { text: '', toolCalls: [{ id: '2', name: 'read_section', args: { section_id: 's2' } }] },
  {
    text: '',
    toolCalls: [
      {
        id: '3',
        name: 'record_finding',
        args: {
          section_id: 's2',
          category: 'privacy',
          risk: 'high',
          title: 'Your data is sold',
          explanation: 'They sell your personal data to third parties.',
          quote: 'sell your personal data',
        },
      },
    ],
  },
  {
    text: '',
    toolCalls: [
      {
        id: '4',
        name: 'finalize_report',
        args: { summary: 'This service sells your data.', overall_risk: 'high', recommendations: ['Avoid signing up'] },
      },
    ],
  },
];

describe('runAnalysis', () => {
  test('drives the full tool loop and returns a canonical report', async () => {
    const provider = createScriptedProvider(HAPPY_SCRIPT);
    const phases = [];
    const report = await runAnalysis({
      text: DOC,
      meta: { source: 'page', url: 'https://example.com/tos', title: 'Example ToS' },
      provider,
      onProgress: (p) => phases.push(p.phase),
    });

    expect(report.summary).toBe('This service sells your data.');
    expect(report.overallRisk).toBe('high');
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].quote).toBe('sell your personal data');
    expect(report.meta.url).toBe('https://example.com/tos');
    expect(report.meta.sectionCount).toBeGreaterThan(0);
    expect(phases).toEqual(expect.arrayContaining(['chunking', 'scanning', 'reading', 'analyzing', 'finalizing']));

    // Tool outputs actually flowed back to the model.
    const listResult = provider.calls.toolResults[0][0];
    expect(listResult.name).toBe('list_sections');
    expect(listResult.output.sections.length).toBeGreaterThan(1);
  });

  test('nudges the model to finalize when it stops with prose', async () => {
    const provider = createScriptedProvider([
      { text: 'Here is my analysis in prose instead of tools.', toolCalls: [] },
      {
        text: '',
        toolCalls: [
          { id: '1', name: 'finalize_report', args: { summary: 'Nudged summary.', overall_risk: 'low' } },
        ],
      },
    ]);
    const report = await runAnalysis({ text: DOC, provider });
    expect(report.summary).toBe('Nudged summary.');
    expect(provider.calls.sent).toHaveLength(2); // kickoff + nudge
  });

  test('falls back gracefully when the model never finalizes', async () => {
    const provider = createScriptedProvider([
      { text: 'Some prose.', toolCalls: [] },
      { text: 'More prose, still no tool call.', toolCalls: [] },
    ]);
    const report = await runAnalysis({ text: DOC, provider });
    expect(report.summary).toContain('More prose');
    expect(report.findings).toEqual([]);
  });

  test('surfaces tool errors to the model instead of crashing', async () => {
    const provider = createScriptedProvider([
      { text: '', toolCalls: [{ id: '1', name: 'read_section', args: { section_id: 'nope' } }] },
      {
        text: '',
        toolCalls: [{ id: '2', name: 'finalize_report', args: { summary: 'Done.', overall_risk: 'low' } }],
      },
    ]);
    const report = await runAnalysis({ text: DOC, provider });
    expect(provider.calls.toolResults[0][0].output.error).toMatch(/Unknown section_id/);
    expect(report.summary).toBe('Done.');
  });

  test('rejects documents that are too short', async () => {
    await expect(runAnalysis({ text: 'too short', provider: {} })).rejects.toThrow(AnalysisError);
  });
});
