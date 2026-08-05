# CLAUDE.md

Guidance for Claude Code (and other AI agents) working in this repository.

## What this project is

Legal Lens AI is a Chrome extension (Manifest V3) with an **agentic AI core**: an
LLM-driven agent that navigates a Terms of Service document through tools
(list/read sections, record findings, finalize a report) and produces a
validated, plain-language risk report for the user.

## Commands

```bash
npm install          # install dependencies
npm test             # jest unit tests (agent core + build scripts)
npm run build        # production build → dist/
npm run dev          # development build with watch (no eval devtool — MV3 CSP)

npm run verify       # what CI runs: test + validate:manifest + build + size
npm run validate:manifest  # MV3 rules, manifest file refs, version sync (needs a build)
npm run validate:manifest:structural  # same minus file refs (safe before a build)
npm run size         # enforce bundle-budget.json
npm run size:update  # regenerate budgets after intentional growth
npm run package      # build + validate + zip → release/
```

There is no runnable dev server: the extension is loaded unpacked from the
**repo root** via `chrome://extensions` → "Load unpacked". `manifest.json`,
`public/*.html`, and `dist/*.js` are all referenced relative to the repo root,
so a build must exist before loading.

**Run `npm run verify` before committing** — it is exactly what CI enforces, so
a green local run means a green PR.

## Architecture

Strict layering — dependencies only point downward:

```
src/
├── components/          # React popup UI (Home / Analyzer / Results routes)
│   └── routes/          #   talks ONLY to services/analysisClient
├── services/
│   └── analysisClient.js  # popup-side client: Port to background, progress cbs
├── extension/           # Chrome-specific glue
│   ├── background.js    #   MV3 service worker: owns analysis lifecycle
│   ├── contentScript.js #   page-text extraction + same-origin doc fetching
│   ├── links.js         #   pure: picks companion legal links off a page
│   └── messages.js      #   ALL message type constants + port name
├── agent/               # provider-agnostic agent core (no chrome.*, no SDKs)
│   ├── orchestrator.js  #   the agent loop (runAnalysis)
│   ├── tools.js         #   tool declarations (plain JSON Schema) + handlers
│   ├── chunker.js       #   heading-aware document segmentation
│   ├── prompts.js       #   system prompt / kickoff / nudge messages
│   └── schema.js        #   report validation & normalization
├── llm/                 # provider layer
│   ├── index.js         #   createProvider(settings), SUPPORTED_MODELS
│   └── geminiProvider.js #  @google/genai chat + function calling
├── storage/
│   └── settings.js      # chrome.storage.local settings (API key, model)
└── options/options.js   # options page logic (vanilla JS, public/options.html)

scripts/                 # CI/release tooling (CommonJS, unit-tested)
├── validate-manifest.js #   MV3 validation + manifest↔package version sync
├── bundle-size.js       #   budget enforcement + PR delta reports
├── package-extension.js #   store zip built from an explicit allowlist
└── publish-chrome-store.js  # Chrome Web Store API v1.1 upload + publish

.github/workflows/
├── ci.yml               # push/PR: test matrix, validate, build, size gate
└── release.yml          # v* tag: verify, package, GitHub release, CWS publish
```

### Data flow for one analysis

1. Popup (`Analyzer.jsx`) calls `startAnalysis()` in `analysisClient`, which opens
   a long-lived Port (`ANALYSIS_PORT`) to the background worker.
2. Background resolves input: `mode: 'page'` → inject `dist/contentScript.js`
   into the active tab and request `EXTRACT_PAGE_TEXT`; `mode: 'text'` → use
   pasted text.
3. Background builds a provider from stored settings and calls
   `runAnalysis({ text, meta, provider, onProgress })`.
4. The orchestrator chunks the document, then loops: model responds with tool
   calls → registry handlers execute → results are sent back — until the model
   calls `finalize_report` (or the turn cap / a one-time nudge is exhausted).
   Mid-run the agent may call `fetch_linked_document` when the text defers to a
   separate policy; those sections are appended to the same store and become
   readable like any other. Handlers are therefore `await`ed and run
   sequentially, so section ids stay stable within a turn.
5. `schema.buildReport()` normalizes everything the model produced; the report is
   persisted to `chrome.storage.session` (`LAST_RESULT_KEY`) and streamed back
   to the popup, which navigates to Results.

### The provider interface (important)

`src/agent/` must stay free of `chrome.*` APIs and vendor SDKs. The orchestrator
only knows this interface:

```js
provider.createSession({ systemPrompt, tools, temperature })
  → { send(text), sendToolResults(results) }   // both resolve { text, toolCalls }
// toolCalls: [{ id, name, args }]
// results:   [{ id, name, output }]
```

To add a new backend (e.g. Anthropic Claude), add `src/llm/<name>Provider.js`
adapting this interface and register it in `src/llm/index.js`. Tool
declarations in `agent/tools.js` are plain JSON Schema; providers convert to
their wire format (see `toGeminiSchema`).

## Conventions & constraints

- **MV3 CSP**: no `eval` — webpack devtool is `cheap-module-source-map` in dev,
  never the default `eval` variants. No remote code.
- **API keys** live in `chrome.storage.local` via the options page. The
  `.env` / `REACT_APP_GEMINI_API_KEY` path is a *dev-only fallback* compiled
  into the bundle; never ship a build made with a real key in `.env`.
- **Messages**: every cross-context message type is a constant in
  `src/extension/messages.js`. Never use raw string literals.
- **Model output is untrusted**: anything crossing the model boundary is
  validated in `agent/schema.js` (bad categories/risks normalize instead of
  crashing; unknown section ids come back to the model as tool errors).
- **The agent cannot fetch a url of its own choosing.** `fetch_linked_document`
  only accepts urls the content script actually found on the page, enforced
  twice: in the tool handler and again in the background's fetcher. Retrieval
  itself runs in the content script — the page context reads same-origin urls
  with no host permission and has a DOM to parse with. Cross-origin policies
  are deliberately out of scope: they would need broad `host_permissions`,
  which triggers extended Chrome Web Store review and a frightening install
  prompt.
- React components never touch `chrome.*` directly — go through
  `services/analysisClient.js` or `storage/settings.js`, which are guarded by
  `isExtensionContext()` so they can be imported in tests.
- Tests are colocated in `src/**/__tests__/` and `scripts/__tests__/`, and run
  in node (no jsdom); the agent core is tested against a scripted mock
  provider and the release scripts against injected fakes — never live APIs.
- **Styling is Tailwind v4**: configured CSS-first via `@import "tailwindcss"`
  and `@source` globs in `src/index.css`. There is no `tailwind.config.js`, and
  `postcss.config.js` uses `@tailwindcss/postcss` (not the v2 `postcss7-compat`
  shim, which silently ships ~3.7 MB of unpurged CSS).
- **Adding a webpack entrypoint** (`popup`, `background`, `contentScript`,
  `options` → `dist/[name].js`) means three coordinated edits: the webpack
  entry, the manifest/HTML reference, and a `bundle-budget.json` entry. CI
  fails on any of the three being missed.
- **Bundle budgets are enforced**, not advisory. Intentional growth is fine —
  run `npm run size:update` and commit `bundle-budget.json` in the same PR so
  the increase is reviewed rather than absorbed silently.
- **Versions must match** across `package.json` and `manifest.json`; a release
  tag `vX.Y.Z` must match both. `validate:manifest` enforces this.

## Long-term direction

See `docs/ARCHITECTURE.md` for the design rationale and the roadmap
(sidepanel UI, Claude provider, clause-pattern knowledge base, eval harness).
`docs/RELEASING.md` covers the CI/release pipeline, bundle budgets, Chrome Web
Store credentials, and a failure playbook. When implementing roadmap items,
keep the layering rules above intact.
