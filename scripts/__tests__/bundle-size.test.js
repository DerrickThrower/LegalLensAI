const { checkBudget, buildBudget, renderMarkdown, formatBytes, formatDelta, isShippedAsset } = require('../bundle-size');

const ASSETS = {
  'background.js': { bytes: 100_000, gzipBytes: 30_000 },
  'popup.js': { bytes: 200_000, gzipBytes: 60_000 },
};

const BUDGET = {
  assets: {
    'background.js': { maxBytes: 120_000 },
    'popup.js': { maxBytes: 220_000 },
  },
};

describe('isShippedAsset', () => {
  test('ships js but not sourcemaps', () => {
    expect(isShippedAsset('popup.js')).toBe(true);
    expect(isShippedAsset('popup.js.map')).toBe(false);
    expect(isShippedAsset('popup.js.LICENSE.txt')).toBe(false);
  });
});

describe('checkBudget', () => {
  test('passes when every asset is under budget', () => {
    const result = checkBudget(ASSETS, BUDGET);
    expect(result.passed).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.totals.bytes).toBe(300_000);
  });

  test('fails and quantifies the overage when an asset exceeds its budget', () => {
    const result = checkBudget({ ...ASSETS, 'popup.js': { bytes: 300_000, gzipBytes: 90_000 } }, BUDGET);
    expect(result.passed).toBe(false);
    expect(result.violations.join()).toMatch(/exceeding its .* budget by/);
    expect(result.rows.find((r) => r.name === 'popup.js').status).toBe('over');
  });

  test('fails on an unbudgeted new asset rather than silently allowing it', () => {
    const result = checkBudget({ ...ASSETS, 'sidepanel.js': { bytes: 10, gzipBytes: 5 } }, BUDGET);
    expect(result.passed).toBe(false);
    expect(result.violations.join()).toMatch(/sidepanel.js" has no entry/);
  });

  test('fails when a budgeted asset disappears from the build', () => {
    const result = checkBudget({ 'popup.js': ASSETS['popup.js'] }, BUDGET);
    expect(result.violations.join()).toMatch(/background.js" was not emitted/);
  });

  test('computes per-asset and total deltas against a baseline', () => {
    const baseline = { assets: { 'background.js': { bytes: 90_000 }, 'popup.js': { bytes: 210_000 } } };
    const result = checkBudget(ASSETS, BUDGET, baseline);
    expect(result.rows.find((r) => r.name === 'background.js').deltaBytes).toBe(10_000);
    expect(result.rows.find((r) => r.name === 'popup.js').deltaBytes).toBe(-10_000);
    expect(result.totals.deltaBytes).toBe(0);
  });
});

describe('buildBudget', () => {
  test('adds headroom above observed sizes and records the observation', () => {
    const budget = buildBudget({ 'popup.js': { bytes: 100_000, gzipBytes: 30_000 } }, 10);
    expect(budget.assets['popup.js'].maxBytes).toBeGreaterThanOrEqual(110_000);
    expect(budget.assets['popup.js'].observedBytes).toBe(100_000);
    expect(budget.headroomPercent).toBe(10);
  });
});

describe('renderMarkdown', () => {
  test('renders a table without a delta column when no baseline is given', () => {
    const md = renderMarkdown(checkBudget(ASSETS, BUDGET));
    expect(md).toContain('| Asset | Size | Gzip | Budget | Status |');
    expect(md).not.toContain('Δ vs base');
    expect(md).toContain('`popup.js`');
  });

  test('adds a delta column and lists violations when present', () => {
    const baseline = { assets: { 'background.js': { bytes: 90_000 }, 'popup.js': { bytes: 210_000 } } };
    const result = checkBudget({ ...ASSETS, 'popup.js': { bytes: 300_000, gzipBytes: 90_000 } }, BUDGET, baseline);
    const md = renderMarkdown(result);
    expect(md).toContain('Δ vs base');
    expect(md).toContain('**Budget violations**');
    expect(md).toContain('size:update');
  });
});

describe('formatting', () => {
  test('formatBytes scales units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  test('formatDelta signs the change', () => {
    expect(formatDelta(0)).toBe('—');
    expect(formatDelta(2048)).toMatch(/^\+/);
    expect(formatDelta(-2048)).toMatch(/^−/);
  });
});
