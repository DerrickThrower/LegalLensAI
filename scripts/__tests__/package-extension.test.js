const fs = require('fs');
const os = require('os');
const path = require('path');
const { collectPackageFiles, createZip, shouldShip } = require('../package-extension');

function makeFixtureRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-lens-pkg-'));
  fs.mkdirSync(path.join(root, 'dist'));
  fs.mkdirSync(path.join(root, 'public'));

  fs.writeFileSync(
    path.join(root, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Test',
      version: '1.0.0',
      icons: { 16: 'icon.png' },
      action: { default_popup: 'public/index.html' },
      background: { service_worker: 'dist/background.js' },
      options_page: 'public/options.html',
    })
  );
  fs.writeFileSync(path.join(root, 'icon.png'), 'png');
  fs.writeFileSync(path.join(root, 'public/index.html'), '<html></html>');
  fs.writeFileSync(path.join(root, 'public/options.html'), '<html></html>');
  fs.writeFileSync(path.join(root, 'dist/background.js'), 'sw');
  fs.writeFileSync(path.join(root, 'dist/popup.js'), 'popup');
  fs.writeFileSync(path.join(root, 'dist/popup.js.map'), 'sourcemap');
  fs.writeFileSync(path.join(root, 'dist/popup.js.LICENSE.txt'), 'license');
  // Files that must never be packaged.
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(root, 'README.md'), '# readme');

  return root;
}

describe('shouldShip', () => {
  test('excludes sourcemaps and license sidecars', () => {
    expect(shouldShip('popup.js')).toBe(true);
    expect(shouldShip('popup.js.map')).toBe(false);
    expect(shouldShip('popup.js.LICENSE.txt')).toBe(false);
  });
});

describe('collectPackageFiles', () => {
  let root;
  beforeAll(() => {
    root = makeFixtureRepo();
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test('includes the manifest, everything it references, and built bundles', () => {
    const files = collectPackageFiles(root);
    expect(files).toEqual(
      expect.arrayContaining([
        'manifest.json',
        'icon.png',
        'public/index.html',
        'public/options.html',
        'dist/background.js',
        'dist/popup.js',
      ])
    );
  });

  test('never packages secrets, docs, or sourcemaps', () => {
    const files = collectPackageFiles(root);
    expect(files).not.toContain('.env');
    expect(files).not.toContain('README.md');
    expect(files).not.toContain('dist/popup.js.map');
    expect(files).not.toContain('dist/popup.js.LICENSE.txt');
  });

  test('fails loudly when the build is missing', () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-lens-bare-'));
    fs.writeFileSync(path.join(bare, 'manifest.json'), JSON.stringify({ manifest_version: 3 }));
    expect(() => collectPackageFiles(bare)).toThrow(/No dist\/ directory/);
    fs.rmSync(bare, { recursive: true, force: true });
  });

  test('fails when the manifest references a file that was never built', () => {
    fs.unlinkSync(path.join(root, 'dist/background.js'));
    expect(() => collectPackageFiles(root)).toThrow(/dist\/background.js/);
    fs.writeFileSync(path.join(root, 'dist/background.js'), 'sw');
  });
});

describe('createZip', () => {
  let root;
  beforeAll(() => {
    root = makeFixtureRepo();
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test('writes a non-empty zip containing the collected files', async () => {
    const files = collectPackageFiles(root);
    const out = path.join(root, 'release', 'test.zip');
    const result = await createZip(files, out, root);

    expect(fs.existsSync(out)).toBe(true);
    expect(result.bytes).toBeGreaterThan(0);
    // Local file headers embed the entry names; spot-check one.
    expect(fs.readFileSync(out).toString('latin1')).toContain('manifest.json');
  });
});
