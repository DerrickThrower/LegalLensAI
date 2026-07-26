#!/usr/bin/env node
/**
 * Publishes a packaged extension to the Chrome Web Store (API v1.1).
 *
 * Auth is a long-lived OAuth refresh token exchanged for a short-lived access
 * token on each run — the standard flow for CI, since there's no browser to
 * complete a consent screen. Credentials come from the environment only, and
 * are never logged.
 *
 * Required env:
 *   CHROME_CLIENT_ID, CHROME_CLIENT_SECRET, CHROME_REFRESH_TOKEN, CHROME_EXTENSION_ID
 *
 * Usage:
 *   node scripts/publish-chrome-store.js --zip release/foo.zip [--target default|trustedTesters]
 *   node scripts/publish-chrome-store.js --zip release/foo.zip --dry-run
 */

const fs = require('fs');
const path = require('path');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const UPLOAD_URL = (id) => `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${id}`;
const PUBLISH_URL = (id) => `https://www.googleapis.com/chromewebstore/v1.1/items/${id}/publish`;
const ITEM_URL = (id) => `https://www.googleapis.com/chromewebstore/v1.1/items/${id}?projection=DRAFT`;

const REQUIRED_ENV = [
  'CHROME_CLIENT_ID',
  'CHROME_CLIENT_SECRET',
  'CHROME_REFRESH_TOKEN',
  'CHROME_EXTENSION_ID',
];

function parseArgs(argv) {
  const args = { zip: null, target: 'default', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case '--zip': args.zip = argv[++i]; break;
      case '--target': args.target = argv[++i]; break;
      case '--dry-run': args.dryRun = true; break;
      default: break;
    }
  }
  return args;
}

function readCredentials(env = process.env) {
  const missing = REQUIRED_ENV.filter((key) => !env[key]);
  if (missing.length) {
    throw new Error(
      `Missing Chrome Web Store credentials: ${missing.join(', ')}.\n` +
        'Set them as repository secrets. See docs/RELEASING.md for how to mint a refresh token.'
    );
  }
  return {
    clientId: env.CHROME_CLIENT_ID,
    clientSecret: env.CHROME_CLIENT_SECRET,
    refreshToken: env.CHROME_REFRESH_TOKEN,
    extensionId: env.CHROME_EXTENSION_ID,
  };
}

async function getAccessToken({ clientId, clientSecret, refreshToken }, fetchImpl = fetch) {
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    // Surface Google's error code but never the credentials themselves.
    throw new Error(
      `Could not exchange refresh token for an access token (HTTP ${response.status}): ` +
        `${body.error || 'unknown error'}${body.error_description ? ` — ${body.error_description}` : ''}. ` +
        'A refresh token is invalidated if it goes unused for 6 months or the OAuth client is rotated.'
    );
  }
  return body.access_token;
}

async function uploadPackage({ accessToken, extensionId, zipPath }, fetchImpl = fetch) {
  const contents = fs.readFileSync(zipPath);
  const response = await fetchImpl(UPLOAD_URL(extensionId), {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-api-version': '2',
      'Content-Type': 'application/zip',
      'Content-Length': String(contents.length),
    },
    body: contents,
  });

  const body = await response.json().catch(() => ({}));
  // The API returns HTTP 200 with uploadState: FAILURE for validation errors,
  // so status alone is not a success signal.
  if (!response.ok || body.uploadState === 'FAILURE') {
    const details = (body.itemError || [])
      .map((e) => `${e.error_code}: ${e.error_detail}`)
      .join('; ');
    throw new Error(`Upload rejected (HTTP ${response.status}, state ${body.uploadState || 'unknown'})${details ? `: ${details}` : ''}`);
  }
  return body;
}

async function publishItem({ accessToken, extensionId, target }, fetchImpl = fetch) {
  const response = await fetchImpl(`${PUBLISH_URL(extensionId)}?publishTarget=${encodeURIComponent(target)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-api-version': '2',
      'Content-Length': '0',
    },
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Publish failed (HTTP ${response.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (!args.zip) throw new Error('Missing --zip <path> argument.');
  const zipPath = path.resolve(args.zip);
  if (!fs.existsSync(zipPath)) throw new Error(`Package not found at ${args.zip}. Run \`npm run package\` first.`);

  const validTargets = ['default', 'trustedTesters'];
  if (!validTargets.includes(args.target)) {
    throw new Error(`Invalid --target "${args.target}". Expected one of: ${validTargets.join(', ')}.`);
  }

  const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(0);

  if (args.dryRun) {
    // Validate credentials are present and well-formed without mutating the
    // store listing — used by the release workflow's dry-run path.
    const credentials = readCredentials();
    console.log('Dry run — nothing was uploaded or published.');
    console.log(`  package:     ${path.relative(process.cwd(), zipPath)} (${sizeKb} KB)`);
    console.log(`  extension:   ${credentials.extensionId}`);
    console.log(`  target:      ${args.target}`);
    return;
  }

  const credentials = readCredentials();

  console.log('Exchanging refresh token for an access token…');
  const accessToken = await getAccessToken(credentials);

  console.log(`Uploading ${path.basename(zipPath)} (${sizeKb} KB) to item ${credentials.extensionId}…`);
  const upload = await uploadPackage({ accessToken, extensionId: credentials.extensionId, zipPath });
  console.log(`  upload state: ${upload.uploadState}`);

  console.log(`Publishing to "${args.target}"…`);
  const result = await publishItem({ accessToken, extensionId: credentials.extensionId, target: args.target });

  const statuses = result.status || [];
  console.log(`  publish status: ${statuses.join(', ') || 'unknown'}`);
  for (const detail of result.statusDetail || []) console.log(`  ${detail}`);

  // Review can take days; a successful call means "queued", not "live".
  if (statuses.includes('OK')) {
    console.log('\nSubmitted. The new version goes live once Chrome Web Store review completes.');
  } else {
    console.log('\nPublish call returned a non-OK status — check the developer dashboard.');
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`\n${err.message}`);
    process.exit(1);
  });
}

module.exports = { readCredentials, getAccessToken, uploadPackage, publishItem, parseArgs, ITEM_URL };
