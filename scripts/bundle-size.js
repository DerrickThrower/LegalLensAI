#!/usr/bin/env node
/**
 * Bundle-size regression gate.
 *
 * An extension bundle only ever grows by accident — a stray `import` of a
 * whole utility library, an unpurged stylesheet — and nobody notices until
 * the popup takes a second to paint. This measures every emitted asset,
 * enforces a committed budget, and (on PRs) reports the delta against the
 * base branch so the growth is visible in review.
 *
 * Usage:
 *   node scripts/bundle-size.js                     # check against budget
 *   node scripts/bundle-size.js --update            # rewrite budget to current sizes
 *   node scripts/bundle-size.js --baseline b.json   # add deltas vs a previous run
 *   node scripts/bundle-size.js --json out.json --markdown out.md
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const BUDGET_FILE = path.join(REPO_ROOT, 'bundle-budget.json');

// Headroom applied when regenerating budgets with --update, so day-to-day
// noise doesn't fail the build but real growth does.
const DEFAULT_HEADROOM_PERCENT = 10;

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB'];
  const exponent = Math.min(Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(value >= 100 || exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

function formatDelta(bytes) {
  if (bytes === 0) return '—';
  return `${bytes > 0 ? '+' : '−'}${formatBytes(Math.abs(bytes))}`;
}

/** Shipped assets only — sourcemaps and license sidecars aren't loaded at runtime. */
function isShippedAsset(filename) {
  return filename.endsWith('.js') && !filename.endsWith('.map');
}

function measureDist(distDir = DIST_DIR) {
  if (!fs.existsSync(distDir)) {
    throw new Error(`No build found at ${path.relative(REPO_ROOT, distDir)}. Run \`npm run build\` first.`);
  }
  const assets = {};
  for (const filename of fs.readdirSync(distDir).sort()) {
    if (!isShippedAsset(filename)) continue;
    const contents = fs.readFileSync(path.join(distDir, filename));
    assets[filename] = {
      bytes: contents.length,
      gzipBytes: zlib.gzipSync(contents, { level: 9 }).length,
    };
  }
  if (Object.keys(assets).length === 0) {
    throw new Error(`No JavaScript assets found in ${path.relative(REPO_ROOT, distDir)}. Did the build succeed?`);
  }
  return assets;
}

/**
 * Compares measured assets against the budget. Returns per-asset rows plus
 * violations. A missing budget entry is a violation too: new entrypoints must
 * be budgeted deliberately, not inherit an implicit "unlimited".
 */
function checkBudget(assets, budget, baseline = null) {
  const rows = [];
  const violations = [];
  const budgeted = budget.assets || {};

  for (const [name, measured] of Object.entries(assets)) {
    const limit = budgeted[name];
    const base = baseline?.assets?.[name];
    const row = {
      name,
      bytes: measured.bytes,
      gzipBytes: measured.gzipBytes,
      maxBytes: limit?.maxBytes ?? null,
      deltaBytes: base ? measured.bytes - base.bytes : null,
      status: 'ok',
    };

    if (!limit) {
      row.status = 'unbudgeted';
      violations.push(
        `"${name}" has no entry in bundle-budget.json. Add one (or run \`npm run size:update\`) so its growth is tracked.`
      );
    } else if (measured.bytes > limit.maxBytes) {
      row.status = 'over';
      const over = measured.bytes - limit.maxBytes;
      violations.push(
        `"${name}" is ${formatBytes(measured.bytes)}, exceeding its ${formatBytes(limit.maxBytes)} budget by ${formatBytes(over)}.`
      );
    }
    rows.push(row);
  }

  // An asset that vanished usually means a renamed webpack entry — which
  // silently breaks whatever the manifest points at.
  for (const name of Object.keys(budgeted)) {
    if (!assets[name]) {
      violations.push(`Budgeted asset "${name}" was not emitted by the build. Was a webpack entry renamed or removed?`);
    }
  }

  const totals = {
    bytes: rows.reduce((sum, r) => sum + r.bytes, 0),
    gzipBytes: rows.reduce((sum, r) => sum + r.gzipBytes, 0),
    deltaBytes: baseline
      ? rows.reduce((sum, r) => sum + (r.deltaBytes || 0), 0)
      : null,
  };

  return { rows, violations, totals, passed: violations.length === 0 };
}

function buildBudget(assets, headroomPercent = DEFAULT_HEADROOM_PERCENT) {
  const scale = 1 + headroomPercent / 100;
  const budgetAssets = {};
  for (const [name, measured] of Object.entries(assets)) {
    budgetAssets[name] = {
      maxBytes: Math.ceil((measured.bytes * scale) / 1024) * 1024,
      observedBytes: measured.bytes,
      observedGzipBytes: measured.gzipBytes,
    };
  }
  return {
    $comment:
      'Bundle-size budgets enforced by scripts/bundle-size.js in CI. maxBytes is the hard ceiling; ' +
      'observed* fields are informational snapshots from the last `npm run size:update`. ' +
      'Raising a ceiling should be a deliberate, reviewed change.',
    headroomPercent,
    generatedAt: new Date().toISOString(),
    assets: budgetAssets,
  };
}

function renderMarkdown(result, { title = 'Bundle size' } = {}) {
  const hasDeltas = result.rows.some((r) => r.deltaBytes !== null);
  const header = hasDeltas
    ? '| Asset | Size | Gzip | Δ vs base | Budget | Status |'
    : '| Asset | Size | Gzip | Budget | Status |';
  const divider = hasDeltas ? '| --- | ---: | ---: | ---: | ---: | :---: |' : '| --- | ---: | ---: | ---: | :---: |';

  const icon = { ok: '✅', over: '❌', unbudgeted: '⚠️' };
  const lines = result.rows.map((row) => {
    const cells = [
      `\`${row.name}\``,
      formatBytes(row.bytes),
      formatBytes(row.gzipBytes),
      ...(hasDeltas ? [row.deltaBytes === null ? 'new' : formatDelta(row.deltaBytes)] : []),
      row.maxBytes === null ? '—' : formatBytes(row.maxBytes),
      icon[row.status],
    ];
    return `| ${cells.join(' | ')} |`;
  });

  const totalCells = [
    '**Total**',
    `**${formatBytes(result.totals.bytes)}**`,
    `**${formatBytes(result.totals.gzipBytes)}**`,
    ...(hasDeltas ? [`**${result.totals.deltaBytes === null ? '—' : formatDelta(result.totals.deltaBytes)}**`] : []),
    '',
    '',
  ];

  const body = [
    `### ${title}`,
    '',
    header,
    divider,
    ...lines,
    `| ${totalCells.join(' | ')} |`,
  ];

  if (result.violations.length) {
    body.push('', '**Budget violations**', '');
    for (const violation of result.violations) body.push(`- ${violation}`);
    body.push('', '_Raising a budget is fine when the growth is intentional — run `npm run size:update` and commit `bundle-budget.json` in the same PR._');
  }

  return body.join('\n');
}

function parseArgs(argv) {
  const args = { update: false, baseline: null, json: null, markdown: null };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case '--update': args.update = true; break;
      case '--baseline': args.baseline = argv[++i]; break;
      case '--json': args.json = argv[++i]; break;
      case '--markdown': args.markdown = argv[++i]; break;
      default: break;
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const assets = measureDist();

  if (args.update) {
    const budget = buildBudget(assets);
    fs.writeFileSync(BUDGET_FILE, `${JSON.stringify(budget, null, 2)}\n`);
    console.log(`Updated bundle-budget.json with ${budget.headroomPercent}% headroom:`);
    for (const [name, entry] of Object.entries(budget.assets)) {
      console.log(`  ${name}: ${formatBytes(entry.observedBytes)} → ceiling ${formatBytes(entry.maxBytes)}`);
    }
    return;
  }

  if (!fs.existsSync(BUDGET_FILE)) {
    console.error('No bundle-budget.json found. Create one with `npm run size:update`.');
    process.exit(1);
  }

  const budget = JSON.parse(fs.readFileSync(BUDGET_FILE, 'utf8'));
  let baseline = null;
  if (args.baseline && fs.existsSync(args.baseline)) {
    try {
      baseline = JSON.parse(fs.readFileSync(args.baseline, 'utf8'));
    } catch {
      console.warn(`Could not parse baseline at ${args.baseline}; reporting without deltas.`);
    }
  }

  const result = checkBudget(assets, budget, baseline);

  if (args.json) {
    fs.writeFileSync(args.json, `${JSON.stringify({ assets, totals: result.totals }, null, 2)}\n`);
  }
  const markdown = renderMarkdown(result);
  if (args.markdown) fs.writeFileSync(args.markdown, `${markdown}\n`);
  console.log(markdown);

  if (!result.passed) {
    console.error(`\nBundle-size check failed with ${result.violations.length} violation(s).`);
    process.exit(1);
  }
  console.log('\nBundle-size check passed.');
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = {
  measureDist,
  checkBudget,
  buildBudget,
  renderMarkdown,
  formatBytes,
  formatDelta,
  isShippedAsset,
};
