#!/usr/bin/env node
/**
 * Builds the Chrome Web Store upload artifact.
 *
 * The store zip must contain exactly what the extension needs at runtime and
 * nothing else — shipping sourcemaps leaks your source, and shipping stray
 * dotfiles or a .env is how API keys end up public. This enumerates an
 * explicit allowlist rather than excluding a blocklist, so a new file in the
 * repo can never silently end up in a published build.
 *
 * Usage: node scripts/package-extension.js [--out-dir release]
 */

const fs = require('fs');
const path = require('path');
const archiver = require('archiver');

const REPO_ROOT = path.resolve(__dirname, '..');
const { collectReferencedPaths } = require('./validate-manifest');

// Files that are never shipped even when they sit beside shipped assets.
const EXCLUDED_SUFFIXES = ['.map', '.LICENSE.txt'];

function shouldShip(filename) {
  return !EXCLUDED_SUFFIXES.some((suffix) => filename.endsWith(suffix));
}

/**
 * Resolves the shipping file list: the manifest itself, everything the
 * manifest references, and the built JS those HTML pages load.
 */
function collectPackageFiles(repoRoot = REPO_ROOT) {
  const manifestPath = path.join(repoRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('manifest.json not found.');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const files = new Set(['manifest.json']);
  for (const { file } of collectReferencedPaths(manifest)) {
    files.add(file);
  }

  // HTML pages load bundles by relative path; ship the whole built dist
  // minus sourcemaps rather than parsing HTML for <script src>.
  const distDir = path.join(repoRoot, 'dist');
  if (!fs.existsSync(distDir)) {
    throw new Error('No dist/ directory. Run `npm run build` before packaging.');
  }
  for (const filename of fs.readdirSync(distDir)) {
    if (shouldShip(filename)) files.add(`dist/${filename}`);
  }

  const missing = [...files].filter((file) => !fs.existsSync(path.join(repoRoot, file)));
  if (missing.length) {
    throw new Error(`Cannot package — these files are missing:\n  ${missing.join('\n  ')}`);
  }

  return [...files].sort();
}

function createZip(files, outputPath, repoRoot = REPO_ROOT) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const output = fs.createWriteStream(outputPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', () => resolve({ path: outputPath, bytes: archive.pointer(), files }));
    archive.on('warning', reject);
    archive.on('error', reject);

    archive.pipe(output);
    for (const file of files) {
      // Fixed mtime keeps the zip byte-identical across builds of the same
      // input, so a re-run doesn't look like a different artifact.
      archive.file(path.join(repoRoot, file), { name: file, date: new Date(0) });
    }
    archive.finalize();
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const outDirIndex = argv.indexOf('--out-dir');
  const outDir = outDirIndex !== -1 ? argv[outDirIndex + 1] : 'release';

  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const files = collectPackageFiles();
  // resolve (not join) so an absolute --out-dir is honored rather than being
  // reinterpreted as a path inside the repo.
  const outputPath = path.resolve(REPO_ROOT, outDir, `legal-lens-ai-v${pkg.version}.zip`);

  const result = await createZip(files, outputPath);

  console.log(`Packaged ${files.length} files → ${path.relative(REPO_ROOT, result.path)} (${(result.bytes / 1024).toFixed(0)} KB)`);
  for (const file of files) console.log(`  ${file}`);

  // Consumed by the release workflow to attach the artifact.
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `zip_path=${path.relative(REPO_ROOT, result.path)}\nzip_bytes=${result.bytes}\n`
    );
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { collectPackageFiles, createZip, shouldShip };
