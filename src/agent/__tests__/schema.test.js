import { validateFinding, buildReport, normalizeRisk, normalizeCategory, sortFindings } from '../schema';

describe('validateFinding', () => {
  test('accepts a well-formed finding', () => {
    const { finding, error } = validateFinding(
      {
        section_id: 's1',
        category: 'privacy',
        risk: 'high',
        title: 'Location tracking',
        explanation: 'The app tracks your location at all times.',
        quote: 'we collect location data',
      },
      ['s1', 's2']
    );
    expect(error).toBeUndefined();
    expect(finding.sectionId).toBe('s1');
    expect(finding.risk).toBe('high');
  });

  test('rejects missing title or explanation', () => {
    expect(validateFinding({ explanation: 'x' }, []).error).toMatch(/title/);
    expect(validateFinding({ title: 'x' }, []).error).toMatch(/explanation/);
  });

  test('rejects unknown section ids but tolerates omitted ones', () => {
    expect(validateFinding({ title: 't', explanation: 'e', section_id: 's9' }, ['s1']).error).toMatch(/section_id/);
    expect(validateFinding({ title: 't', explanation: 'e' }, ['s1']).finding.sectionId).toBeNull();
  });

  test('normalizes bad category/risk values instead of failing', () => {
    expect(normalizeRisk('CRITICAL')).toBe('medium');
    expect(normalizeCategory('Data Sharing')).toBe('data-sharing');
    expect(normalizeCategory('weird')).toBe('other');
  });
});

describe('buildReport', () => {
  const findings = [
    { sectionId: 's1', category: 'privacy', risk: 'low', title: 'a', explanation: 'e', quote: null },
    { sectionId: 's2', category: 'liability', risk: 'high', title: 'b', explanation: 'e', quote: null },
  ];

  test('sorts findings by severity and assigns ids', () => {
    const report = buildReport({
      finalArgs: { summary: 'S', overall_risk: 'high', recommendations: ['do x'] },
      findings,
      meta: { source: 'text' },
    });
    expect(report.findings[0].risk).toBe('high');
    expect(report.findings.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(report.overallRisk).toBe('high');
    expect(report.recommendations).toEqual(['do x']);
  });

  test('derives overall risk and uses fallback summary when finalize missing', () => {
    const report = buildReport({ finalArgs: null, findings, fallbackSummary: 'fallback', meta: {} });
    expect(report.summary).toBe('fallback');
    expect(report.overallRisk).toBe('high');
  });

  test('sortFindings does not mutate input', () => {
    const input = [...findings];
    sortFindings(input);
    expect(input[0].risk).toBe('low');
  });
});
