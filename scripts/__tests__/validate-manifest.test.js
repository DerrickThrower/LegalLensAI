const path = require('path');
const fs = require('fs');
const {
  validateManifest,
  isValidExtensionVersion,
  collectReferencedPaths,
} = require('../validate-manifest');

const VALID_MANIFEST = {
  manifest_version: 3,
  name: 'Legal Lens AI',
  version: '2.1.0',
  description: 'Reads Terms of Service for you.',
  icons: { 16: 'icon.png' },
  action: { default_popup: 'public/index.html' },
  background: { service_worker: 'dist/background.js' },
  options_page: 'public/options.html',
  permissions: ['storage', 'activeTab', 'scripting'],
};

describe('isValidExtensionVersion', () => {
  test.each(['1', '1.0', '2.1.0', '1.2.3.4', '0.0.1', '65535.65535'])('accepts %s', (version) => {
    expect(isValidExtensionVersion(version)).toBe(true);
  });

  test.each([
    ['1.2.3.4.5', 'more than four parts'],
    ['01.2', 'leading zero'],
    ['1.65536', 'part above 65535'],
    ['1.2.3-beta', 'prerelease suffix'],
    ['v1.0.0', 'v prefix'],
    ['', 'empty'],
  ])('rejects %s (%s)', (version) => {
    expect(isValidExtensionVersion(version)).toBe(false);
  });
});

describe('validateManifest', () => {
  test('accepts a well-formed MV3 manifest', () => {
    const { valid, errors } = validateManifest(VALID_MANIFEST, { packageVersion: '2.1.0' });
    expect(errors).toEqual([]);
    expect(valid).toBe(true);
  });

  test('rejects MV2', () => {
    const { errors } = validateManifest({ ...VALID_MANIFEST, manifest_version: 2 }, {});
    expect(errors.join()).toMatch(/manifest_version must be 3/);
  });

  test('catches version drift against package.json', () => {
    const { errors } = validateManifest(VALID_MANIFEST, { packageVersion: '9.9.9' });
    expect(errors.join()).toMatch(/Version drift/);
  });

  test('rejects MV2-style background declarations', () => {
    const { errors } = validateManifest(
      { ...VALID_MANIFEST, background: { scripts: ['bg.js'] } },
      {}
    );
    expect(errors.join()).toMatch(/background.scripts/);
  });

  test('flags a missing referenced file with the key that referenced it', () => {
    const { errors } = validateManifest(VALID_MANIFEST, {
      fileExists: (file) => file !== 'dist/background.js',
    });
    expect(errors.join()).toMatch(/background.service_worker references "dist\/background.js"/);
  });

  test('checkFileRefs:false skips file-existence checks but keeps structural rules', () => {
    const missingEverything = () => false;

    // Full mode flags the unbuilt bundle...
    const full = validateManifest(VALID_MANIFEST, { fileExists: missingEverything });
    expect(full.valid).toBe(false);

    // ...structural mode does not, since dist/ legitimately does not exist
    // before the build step in CI.
    const structural = validateManifest(VALID_MANIFEST, {
      fileExists: missingEverything,
      checkFileRefs: false,
      packageVersion: '2.1.0',
    });
    expect(structural.errors).toEqual([]);

    // But it still catches everything that does not depend on build output.
    const structuralDrift = validateManifest(
      { ...VALID_MANIFEST, manifest_version: 2 },
      { fileExists: missingEverything, checkFileRefs: false, packageVersion: '9.9.9' }
    );
    expect(structuralDrift.errors.join()).toMatch(/manifest_version must be 3/);
    expect(structuralDrift.errors.join()).toMatch(/Version drift/);
  });

  test('rejects a CSP that permits remote code or eval', () => {
    const { errors } = validateManifest(
      { ...VALID_MANIFEST, content_security_policy: { extension_pages: "script-src 'self' 'unsafe-eval'" } },
      {}
    );
    expect(errors.join()).toMatch(/unsafe-eval/);
  });

  test('enforces store listing length limits', () => {
    const { errors } = validateManifest(
      { ...VALID_MANIFEST, description: 'x'.repeat(200) },
      {}
    );
    expect(errors.join()).toMatch(/limit is 132/);
  });

  test('warns (but does not fail) on sensitive permissions', () => {
    const { valid, warnings } = validateManifest(
      { ...VALID_MANIFEST, permissions: ['storage', 'cookies'] },
      { packageVersion: '2.1.0' }
    );
    expect(valid).toBe(true);
    expect(warnings.join()).toMatch(/cookies/);
  });

  test('warns on unrecognized keys', () => {
    const { warnings } = validateManifest({ ...VALID_MANIFEST, permisions: [] }, { packageVersion: '2.1.0' });
    expect(warnings.join()).toMatch(/permisions/);
  });
});

describe('collectReferencedPaths', () => {
  test('finds paths across icons, action, background, options, and content scripts', () => {
    const refs = collectReferencedPaths({
      ...VALID_MANIFEST,
      content_scripts: [{ js: ['dist/cs.js'], css: ['cs.css'] }],
      web_accessible_resources: [{ resources: ['asset.png'] }],
    });
    const files = refs.map((r) => r.file);
    expect(files).toEqual(
      expect.arrayContaining(['icon.png', 'public/index.html', 'dist/background.js', 'public/options.html', 'dist/cs.js', 'cs.css', 'asset.png'])
    );
  });
});

describe('the repository manifest', () => {
  test('passes validation against the real files on disk', () => {
    const repoRoot = path.resolve(__dirname, '../..');
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'manifest.json'), 'utf8'));
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

    const { errors } = validateManifest(manifest, {
      packageVersion: pkg.version,
      // dist/ may not be built in a bare test run, so only assert on the
      // structural rules and repo-tracked files here.
      fileExists: (file) => file.startsWith('dist/') || fs.existsSync(path.join(repoRoot, file)),
    });
    expect(errors).toEqual([]);
  });
});
