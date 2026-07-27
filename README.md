# Legal Lens AI: An Agentic ToS Analyst in Your Browser

A Chrome extension whose AI agent *reads* Terms of Service the way a careful
human would — section by section, collecting evidence — and explains in plain
language what you're agreeing to.

![Legal Lens AI logo](LegalLensAI.png)

## Overview

Legal Lens AI empowers users to understand what they're agreeing to when they
click "I Accept". Instead of a single summarization prompt, it runs an
**agentic analysis loop**: the model navigates the document through tools,
reads the sections that matter, records findings backed by verbatim quotes,
and finalizes a structured risk report.

- **Analyze the page you're on** — one click extracts and analyzes the ToS in the active tab (or paste text manually)
- **Evidence-backed findings** — every concern carries a category, a risk level, and a quote from the document
- **Risk-graded report** — overall risk, plain-language summary, and concrete recommendations
- **Live progress** — watch the agent scan, read, and record findings in real time

## Installation

### For Users
1. Clone this repository (or download a release)
2. Run `npm install && npm run build`
3. Open Chrome and navigate to `chrome://extensions/`
4. Enable "Developer mode" (toggle in the top right)
5. Click "Load unpacked" and select the project directory
6. Right-click the extension icon → **Options**, and paste your Gemini API key
   (free at [Google AI Studio](https://aistudio.google.com/apikey))

### For Developers
Same as above; optionally create a `.env` from `.env.example` so a dev API key
is available without opening the options page. Then:

```bash
npm run dev    # rebuild on change
npm test       # unit tests (agent core + release scripts)
npm run verify # everything CI enforces: test + manifest validation + build + bundle budgets
```

## Usage

1. Open the page whose terms you want reviewed (or copy the text)
2. Click the Legal Lens AI icon → **Get Started**
3. Click **Analyze current page**, or paste text and click **Analyze pasted text**
4. Read the report: overall risk, summary, concerns with quotes, and what you can do about them

## How it works

```
popup (React) ── Port ──▶ MV3 service worker ──▶ agent orchestrator
                                │                    │  tools: list_sections,
                    content script (on demand)       │  read_section,
                    extracts page text               │  record_finding,
                                                     │  finalize_report
                                                     ▼
                                        LLM provider (Gemini function calling)
```

The agent core is provider-agnostic — see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
for the design and roadmap, and [`CLAUDE.md`](CLAUDE.md) for the contributor/agent guide.

## Build & release automation

Every push and pull request runs a full gate in GitHub Actions, and tagged
releases ship to the Chrome Web Store without a manual upload:

- **Manifest validation** — MV3 rules, Chrome Web Store listing limits, and
  cross-checks that every file the manifest references was actually built and
  that `manifest.json` / `package.json` versions agree
- **Bundle-size budgets** — hard per-asset ceilings in `bundle-budget.json`,
  with a PR comment showing the size delta against the base branch
- **Packaged artifacts** — store zip built from an explicit allowlist, so
  sourcemaps and secrets can't be published by accident
- **Automated releases** — a `v*` tag verifies the version, runs the full gate,
  publishes a GitHub Release, and submits to the Chrome Web Store via API

See [`docs/RELEASING.md`](docs/RELEASING.md) for the pipeline, credential setup,
and failure playbook.

## Technology Stack

- **React 19** + **React Router** — popup UI
- **Tailwind CSS v4** — styling (CSS-first config, no `tailwind.config.js`)
- **@google/genai** — Gemini function calling (agent tool use)
- **Chrome Extension APIs (MV3)** — service worker, scripting, storage
- **Webpack** — multi-entry bundling (popup / background / content script / options)
- **Jest** — unit tests for the agent core and release tooling
- **GitHub Actions** — CI gate + automated Chrome Web Store releases

## Disclaimer

Legal Lens AI produces AI-generated informational summaries. It is not a law
firm and its output is not legal advice.
