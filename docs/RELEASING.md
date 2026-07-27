# Releasing

Everything below runs in CI; the local commands exist so you can reproduce a
failure without pushing.

## Pipeline overview

| Stage | Trigger | What it does | Blocks on failure |
|---|---|---|---|
| `CI / test` | every push + PR | Jest on Node 20 and 22 | ✅ |
| `CI / validate` | every push + PR | MV3 manifest validation, structural rules only (no build in this job) | ✅ |
| `CI / build` | every push + PR | Production build, re-validate against `dist/`, bundle-size budget, PR size comment, artifact upload | ✅ |
| `Release / verify` | `v*` tag, manual | Version cross-check, tests, validation, build, size gate, zip | ✅ |
| `Release / github-release` | `v*` tag | GitHub Release with the zip attached | ✅ |
| `Release / chrome-web-store` | `v*` tag, manual | Upload + publish via CWS API | ✅ |

## Local equivalents

```bash
npm run verify            # test + validate:manifest + build + size  (what CI runs)
npm run validate:manifest # MV3 rules, file references, version sync (needs a build)
npm run validate:manifest:structural  # same minus file references (no build needed)
npm run size              # bundle budgets; --baseline for deltas
npm run size:update       # regenerate bundle-budget.json after intentional growth
npm run package           # build + validate + zip → release/legal-lens-ai-v<version>.zip
```

## Bundle-size budgets

`bundle-budget.json` holds a hard `maxBytes` ceiling per emitted asset. CI fails
when an asset exceeds its ceiling, when a new asset appears with no budget, or
when a budgeted asset stops being emitted (usually a renamed webpack entry).

On pull requests the job also builds the merge base and posts a sticky comment
with per-asset deltas, so growth is visible during review rather than discovered
months later.

When growth is intentional:

```bash
npm run build && npm run size:update
git add bundle-budget.json          # commit it in the same PR as the growth
```

Budgets are regenerated with 10% headroom over observed size, so normal
dependency churn doesn't trip the gate but a new heavyweight import does.

## Cutting a release

1. Bump the version in **both** `package.json` and `manifest.json` — they must
   match, and `validate:manifest` fails the build if they drift.
2. Merge to `main`.
3. Tag and push:
   ```bash
   git tag v2.1.0 && git push origin v2.1.0
   ```
4. The `Release` workflow verifies the tag matches the manifest version, runs
   the full gate, publishes a GitHub Release, and submits to the Chrome Web
   Store `default` track.

A manual `workflow_dispatch` run defaults to **dry-run** against
**trustedTesters** — the safe path is the default, and publishing to the public
track requires a tag.

## Chrome Web Store credentials

The publish job reads four repository secrets, scoped to the protected
`chrome-web-store` environment:

| Secret | Where it comes from |
|---|---|
| `CHROME_EXTENSION_ID` | The item ID in the developer dashboard URL |
| `CHROME_CLIENT_ID` | Google Cloud OAuth 2.0 client (type: Desktop app) |
| `CHROME_CLIENT_SECRET` | Same OAuth client |
| `CHROME_REFRESH_TOKEN` | Minted once via the consent flow below |

### Minting a refresh token

1. In Google Cloud Console, enable the **Chrome Web Store API** and create an
   OAuth 2.0 client ID of type **Desktop app**.
2. Visit this URL in a browser signed in as the extension's publisher account,
   substituting your client ID:
   ```
   https://accounts.google.com/o/oauth2/auth?response_type=code&scope=https://www.googleapis.com/auth/chromewebstore&client_id=YOUR_CLIENT_ID&redirect_uri=urn:ietf:wg:oauth:2.0:oob&access_type=offline&prompt=consent
   ```
3. Exchange the returned code for a refresh token:
   ```bash
   curl -s https://oauth2.googleapis.com/token \
     -d client_id=YOUR_CLIENT_ID \
     -d client_secret=YOUR_CLIENT_SECRET \
     -d code=THE_CODE \
     -d grant_type=authorization_code \
     -d redirect_uri=urn:ietf:wg:oauth:2.0:oob
   ```
4. Store `refresh_token` as the `CHROME_REFRESH_TOKEN` secret.

`access_type=offline&prompt=consent` is what makes Google return a refresh
token; without both, step 3 returns only a short-lived access token.

**Rotation note:** a refresh token is invalidated if it goes unused for six
months, if the publisher account password changes, or if the OAuth client is
rotated. A failed release with `invalid_grant` means re-running the steps above.

## What gets shipped

`scripts/package-extension.js` builds the zip from an explicit allowlist — the
manifest, every path the manifest references, and the built bundles — rather
than excluding a blocklist. Sourcemaps and `.LICENSE.txt` sidecars are dropped;
nothing outside that set can reach a published build, so a stray `.env` cannot
be packaged by accident.

## Failure playbook

| Symptom | Cause | Fix |
|---|---|---|
| `Version drift: manifest.json is X but package.json is Y` | Bumped one, forgot the other | Sync both |
| `Tag vX implies version Y but the manifest says Z` | Tagged without bumping | Delete tag, bump, re-tag |
| `"popup.js" ... exceeding its budget` | Bundle grew | Justify and `npm run size:update`, or trim the import |
| `"x.js" has no entry in bundle-budget.json` | New webpack entry | `npm run size:update` |
| `Budgeted asset "x.js" was not emitted` | Renamed/removed entry | Update webpack entries and budgets together |
| `references "dist/foo.js", which does not exist` | Manifest points at an unbuilt file — or `validate:manifest` was run without a build | Run `npm run build` first, or use `validate:manifest:structural`; if the file is genuinely never emitted, add the webpack entry or fix the manifest path |
| `Upload rejected ... ITEM_NOT_UPDATABLE` | A previous submission is still in review | Wait for review to finish |
| `invalid_grant` | Expired/revoked refresh token | Re-mint (see above) |
