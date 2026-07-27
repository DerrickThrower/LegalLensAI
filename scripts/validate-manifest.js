#!/usr/bin/env node
/**
 * Manifest V3 validation gate.
 *
 * Catches the class of bug that only shows up as a silent failure after
 * "Load unpacked": a manifest that references a file the build doesn't emit,
 * a version that drifted from package.json, or a permission we never use.
 *
 * Pure functions here are unit-tested; the CLI at the bottom wires them to
 * the real filesystem. Exits 1 on any error so CI fails the job.
 */

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');

// Permissions that meaningfully expand the extension's reach. Adding one
// should be a deliberate, reviewed act — the Chrome Web Store review team
// treats these as justification-required.
const SENSITIVE_PERMISSIONS = new Set([
  'tabs',
  'webRequest',
  'webRequestBlocking',
  'cookies',
  'history',
  'bookmarks',
  'downloads',
  'management',
  'nativeMessaging',
  'debugger',
  'proxy',
  'privacy',
  '<all_urls>',
]);

const KNOWN_MV3_KEYS = new Set([
  'manifest_version', 'name', 'version', 'description', 'icons', 'action',
  'background', 'content_scripts', 'permissions', 'host_permissions',
  'options_page', 'options_ui', 'web_accessible_resources', 'content_security_policy',
  'default_locale', 'minimum_chrome_version', 'commands', 'side_panel',
  'declarative_net_request', 'author', 'homepage_url', 'short_name',
  'version_name', 'storage', 'omnibox', 'chrome_url_overrides', 'devtools_page',
  'externally_connectable', 'incognito', 'key', 'offline_enabled', 'sandbox',
  'update_url', 'cross_origin_embedder_policy', 'cross_origin_opener_policy',
]);

/**
 * Chrome requires 1-4 dot-separated integers, each 0-65535, no leading zeros.
 * Store uploads are rejected outright for violations, so check it here.
 */
function isValidExtensionVersion(version) {
  if (typeof version !== 'string') return false;
  const parts = version.split('.');
  if (parts.length < 1 || parts.length > 4) return false;
  return parts.every((part) => {
    if (!/^\d+$/.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    return Number(part) <= 65535;
  });
}

/**
 * Collects every path the manifest points at, tagged with the manifest key
 * that referenced it, so a missing file reports where it came from.
 */
function collectReferencedPaths(manifest) {
  const refs = [];
  const add = (source, value) => {
    if (typeof value === 'string' && value.trim()) refs.push({ source, file: value });
  };

  for (const size of Object.keys(manifest.icons || {})) {
    add(`icons.${size}`, manifest.icons[size]);
  }
  add('action.default_popup', manifest.action?.default_popup);
  for (const size of Object.keys(manifest.action?.default_icon || {})) {
    add(`action.default_icon.${size}`, manifest.action.default_icon[size]);
  }
  add('background.service_worker', manifest.background?.service_worker);
  add('options_page', manifest.options_page);
  add('options_ui.page', manifest.options_ui?.page);
  add('side_panel.default_path', manifest.side_panel?.default_path);

  (manifest.content_scripts || []).forEach((entry, i) => {
    (entry.js || []).forEach((file) => add(`content_scripts[${i}].js`, file));
    (entry.css || []).forEach((file) => add(`content_scripts[${i}].css`, file));
  });

  (manifest.web_accessible_resources || []).forEach((entry, i) => {
    (entry.resources || []).forEach((file) => add(`web_accessible_resources[${i}]`, file));
  });

  return refs;
}

/**
 * Structural validation. `fileExists` is injected so this stays a pure
 * function under test.
 *
 * `checkFileRefs: false` skips the referenced-file existence checks, for the
 * pre-build CI pass where `dist/` legitimately does not exist yet. The
 * post-build pass runs with them on.
 */
function validateManifest(
  manifest,
  { packageVersion, fileExists = () => true, checkFileRefs = true } = {}
) {
  const errors = [];
  const warnings = [];

  if (manifest.manifest_version !== 3) {
    errors.push(`manifest_version must be 3 (found ${JSON.stringify(manifest.manifest_version)}). MV2 is no longer accepted by the Chrome Web Store.`);
  }

  for (const field of ['name', 'version', 'description']) {
    if (!manifest[field] || !String(manifest[field]).trim()) {
      errors.push(`Missing required field "${field}".`);
    }
  }

  // Store listing limits — exceeding these fails the upload, not the build.
  if (manifest.name && manifest.name.length > 75) {
    errors.push(`"name" is ${manifest.name.length} chars; the Chrome Web Store limit is 75.`);
  }
  if (manifest.description && manifest.description.length > 132) {
    errors.push(`"description" is ${manifest.description.length} chars; the Chrome Web Store limit is 132.`);
  }

  if (!isValidExtensionVersion(manifest.version)) {
    errors.push(`"version" (${JSON.stringify(manifest.version)}) is not a valid Chrome extension version: 1-4 dot-separated integers, each 0-65535, no leading zeros.`);
  }

  if (packageVersion && manifest.version !== packageVersion) {
    errors.push(`Version drift: manifest.json is "${manifest.version}" but package.json is "${packageVersion}". These must match so a release tag is unambiguous.`);
  }

  // MV3 uses a service worker; background pages/scripts are MV2 leftovers.
  if (manifest.background) {
    if (manifest.background.scripts || manifest.background.page) {
      errors.push('MV3 does not support background.scripts or background.page — use background.service_worker.');
    }
    if (!manifest.background.service_worker) {
      errors.push('background is declared without a service_worker.');
    }
  }

  // Remote code is the single most common MV3 review rejection.
  const csp = manifest.content_security_policy;
  if (typeof csp === 'string') {
    errors.push('content_security_policy must be an object in MV3 (e.g. { "extension_pages": "..." }).');
  } else if (csp?.extension_pages && /unsafe-eval|https?:\/\//.test(csp.extension_pages)) {
    errors.push('content_security_policy.extension_pages allows unsafe-eval or remote code, which MV3 forbids.');
  }

  for (const permission of manifest.permissions || []) {
    if (SENSITIVE_PERMISSIONS.has(permission)) {
      warnings.push(`Permission "${permission}" is sensitive and will require written justification during Chrome Web Store review.`);
    }
  }
  for (const host of manifest.host_permissions || []) {
    if (host === '<all_urls>' || host === '*://*/*') {
      warnings.push(`host_permission "${host}" requests every site; expect extended review.`);
    }
  }

  for (const key of Object.keys(manifest)) {
    if (!KNOWN_MV3_KEYS.has(key)) {
      warnings.push(`Unrecognized manifest key "${key}" — typo, or a newer Chrome feature than this validator knows about.`);
    }
  }

  if (checkFileRefs) {
    for (const { source, file } of collectReferencedPaths(manifest)) {
      if (!fileExists(file)) {
        errors.push(`${source} references "${file}", which does not exist. Did the build run?`);
      }
    }
  }

  return { errors, warnings, valid: errors.length === 0 };
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`Could not read ${path.relative(REPO_ROOT, filePath)}: ${err.message}`);
  }
}

function main() {
  // --structural-only validates everything that does not depend on build
  // output, so it can run before `npm run build` for fast feedback.
  const structuralOnly = process.argv.includes('--structural-only');

  const manifest = readJson(path.join(REPO_ROOT, 'manifest.json'));
  const pkg = readJson(path.join(REPO_ROOT, 'package.json'));

  const { errors, warnings } = validateManifest(manifest, {
    packageVersion: pkg.version,
    checkFileRefs: !structuralOnly,
    // Manifest paths are relative to the repo root, which is what gets loaded
    // unpacked and what gets zipped for the store.
    fileExists: (file) => fs.existsSync(path.join(REPO_ROOT, file)),
  });

  for (const warning of warnings) console.warn(`  warning  ${warning}`);
  for (const error of errors) console.error(`  error    ${error}`);

  const mode = structuralOnly ? 'structural only' : 'including file references';
  if (errors.length) {
    console.error(`\nManifest validation failed (${mode}): ${errors.length} error(s), ${warnings.length} warning(s).`);
    process.exit(1);
  }

  console.log(`Manifest OK — MV3, v${manifest.version}, ${mode}, ${warnings.length} warning(s).`);
}

if (require.main === module) main();

module.exports = { validateManifest, isValidExtensionVersion, collectReferencedPaths, SENSITIVE_PERMISSIONS };
