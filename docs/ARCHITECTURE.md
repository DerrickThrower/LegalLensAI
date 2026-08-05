# Legal Lens AI — Architecture

This document explains *why* the codebase is shaped the way it is and where it
is headed. For the day-to-day map (commands, directory layout, conventions),
see [`CLAUDE.md`](../CLAUDE.md).

## Design goals

1. **Agentic, not single-shot.** The original prototype sent the first 1,500
   characters of a document to the model once and hoped for parseable JSON.
   Real ToS documents are tens of thousands of words; the interesting clauses
   are buried. The agent model treats analysis as *navigation*: the model sees
   a section index, decides what to read, records evidence-backed findings as
   it goes, and only then writes a report.
2. **Provider independence.** Model APIs churn. Everything vendor-specific is
   confined to `src/llm/`; the agent core speaks a minimal session interface
   and plain JSON Schema tool declarations.
3. **Extension-hostile constraints made explicit.** MV3 service workers are
   ephemeral, popups die on blur, CSP forbids eval. The architecture puts
   long-running work in the service worker, streams progress over a Port, and
   persists results to `chrome.storage.session` so UI state is recoverable.
4. **Untrusted model boundary.** Every payload from the model passes through
   validation (`agent/schema.js`). Malformed tool arguments become tool-level
   errors the model can correct; malformed enums normalize to safe defaults.

## The agent loop

```
┌─────────┐   kickoff    ┌───────────┐  tool calls  ┌──────────────┐
│ chunker │ ──sections──▶│   model    │─────────────▶│ tool registry │
└─────────┘              │ (via LLM  │◀─────────────│ list_sections │
                         │ provider) │ tool results │ read_section  │
                         └───────────┘              │ record_finding│
                               │ finalize_report    │ finalize_...  │
                               ▼                    └──────────────┘
                        schema.buildReport ──▶ canonical report v2
```

- **Working memory lives in the tools**, not the transcript: findings
  accumulate in the registry, so the final report is assembled from validated
  tool calls rather than parsed from free text.
- **The document set is discovered, not fixed.** A ToS routinely pushes the
  substance into a separate document — "we handle your data as described in
  our Privacy Policy" is meaningless on its own. When the agent reads a clause
  that defers that way, it can call `fetch_linked_document`; the retrieved
  policy is segmented and appended to the same section store, and is then read
  and cited exactly like the original. This is the part of the design a single
  large prompt cannot replicate: the second document's existence is only
  discoverable by reading the first, so no amount of context window substitutes
  for a retrieval step. It is also why the tool registry is mutable and the
  orchestrator awaits its handlers.
- **Termination** is tool-driven (`finalize_report`), with three safety nets:
  a turn cap, a one-time "nudge" if the model answers in prose, and a fallback
  report built from accumulated findings + last prose if it never finalizes.
- **Evidence discipline**: findings carry a section id (validated against the
  chunker's output) and a verbatim quote, which the UI renders so users can
  check the agent's work.

## Report schema (v2)

```ts
{
  version: 2,
  summary: string,
  overallRisk: 'low' | 'medium' | 'high',   // model-set or derived from findings
  findings: [{ id, sectionId, category, risk, title, explanation, quote }],
  recommendations: string[],
  meta: { source, url, title, sectionCount, wordCount, model, finishedAt }
}
```

`category` and `risk` are closed vocabularies (`agent/schema.js`); unknown
values normalize (`other` / `medium`) rather than fail.

## Runtime topology

| Context | Code | Responsibility |
|---|---|---|
| Popup (React) | `components/`, `services/analysisClient.js` | UX, progress display, results rendering |
| Service worker | `extension/background.js` | Analysis lifecycle, input resolution, provider construction, result persistence |
| Content script (on demand) | `extension/contentScript.js` | Readable-text extraction from the active tab |
| Options page | `options/`, `public/options.html` | API key + model settings (`chrome.storage.local`) |

The popup ↔ worker channel is a named long-lived Port; if the popup closes
mid-run the worker finishes anyway and the report is recovered from
`chrome.storage.session` on next open.

## Roadmap

Ordered roughly by value/effort. Each item respects the existing layering.

1. **Anthropic Claude provider** — `src/llm/claudeProvider.js` implementing the
   session interface with the Messages API tool-use loop; add to
   `SUPPORTED_MODELS` and a provider selector in options. The agent core needs
   zero changes.
2. **Side panel UI** — migrate results to `chrome.sidePanel` so reports survive
   focus changes and can sit beside the document being read.
3. **Cross-origin linked documents** — retrieval is currently same-origin only,
   because reaching other origins needs broad `host_permissions` (extended
   store review, alarming install prompt). The path forward is
   `optional_host_permissions` requested from the popup on a user gesture, so
   the scary prompt appears only for users who want that coverage.
4. **Clause-pattern knowledge base** — a curated library of known-hostile
   clause patterns (e.g. perpetual content licenses, class-action waivers)
   exposed to the agent as a `match_known_patterns` tool; enables
   "compared to typical ToS" framing.
4. **Auto-detection** — lightweight heuristic (URL/title/link-text) that badges
   the extension icon when the current page looks like a ToS/privacy policy.
5. **Eval harness** — a corpus of real ToS documents with expected findings;
   score agent runs (finding recall, quote fidelity, risk calibration) in CI
   behind an API-key secret. This is the guardrail for prompt/model changes.
6. **History & diffing** — persist reports per-domain in `chrome.storage.local`
   and diff against previous analyses ("this ToS got worse since March").
7. **TypeScript migration** — start with `agent/` and `llm/` (the contract
   surfaces), components last.

## Delivery pipeline

Release engineering is treated as part of the architecture, not an afterthought:
an extension that can't be shipped safely can't be iterated on. Full details in
[`RELEASING.md`](RELEASING.md).

```
PR ──▶ CI: jest (Node 20/22) ─┐
       manifest validation ───┼─▶ merge ──▶ tag v* ──▶ verify (version cross-check,
       build + budget gate ───┘                        full gate) ──▶ zip
                                                            │
                                              ┌─────────────┴─────────────┐
                                              ▼                           ▼
                                     GitHub Release            Chrome Web Store
                                     (artifact attached)       (API v1.1, protected env)
```

Three properties are worth calling out, because each closes a failure mode that
is invisible until it reaches users:

- **Manifest validation runs twice** — once standalone (fast structural
  feedback) and once after the build, when the manifest's file references can
  be checked against what webpack actually emitted. A manifest pointing at a
  bundle that no longer exists otherwise fails silently at "Load unpacked".
- **Bundle budgets are hard ceilings**, and a *new* asset with no budget fails
  too. This is what caught the Tailwind misconfiguration that was shipping a
  4.1 MB popup; the gate exists so that class of regression is a red check
  rather than an archaeology project.
- **The store zip is an allowlist**, derived from the manifest's own
  references. Excluding a blocklist means every new file in the repo is one
  oversight away from being published; an allowlist means a stray `.env`
  cannot be packaged even in principle.

## Decisions log

- **2026-07** Rebuilt from single-shot prompt → tool-driven agent loop
  (this document). Chose Gemini function calling via `@google/genai` (the
  successor to the deprecated `@google/generative-ai`), keys moved from
  bundle-time env to `chrome.storage.local`, jest added for the agent core.
- **2026-07** Added the CI/release pipeline: manifest validation, bundle-size
  budgets with PR delta reporting, allowlist-based packaging, and automated
  Chrome Web Store publishing. Migrated Tailwind v2-compat → v4 CSS-first
  config in the process; the misconfigured PostCSS plugin had been emitting
  the entire unpurged Tailwind stylesheet, and `popup.js` went 4.1 MB → 276 KB
  (−93%) as a result. Budgets were then set against the corrected sizes.
