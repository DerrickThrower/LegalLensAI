// Canonical report shape produced by the agent and consumed by the UI.
// Everything that crosses the model boundary is validated/normalized here so
// downstream code never handles malformed model output.

export const RISK_LEVELS = ['low', 'medium', 'high'];

export const FINDING_CATEGORIES = [
  'privacy',
  'data-sharing',
  'content-rights',
  'liability',
  'dispute-resolution',
  'termination',
  'billing',
  'changes-to-terms',
  'other',
];

const RISK_ORDER = { high: 0, medium: 1, low: 2 };

export function normalizeRisk(value) {
  const risk = String(value || '').toLowerCase().trim();
  return RISK_LEVELS.includes(risk) ? risk : 'medium';
}

export function normalizeCategory(value) {
  const category = String(value || '').toLowerCase().trim().replace(/[\s_]+/g, '-');
  return FINDING_CATEGORIES.includes(category) ? category : 'other';
}

// Validates a record_finding tool call. Returns { finding } or { error }.
export function validateFinding(args, sectionIds) {
  if (!args || typeof args !== 'object') return { error: 'Finding must be an object.' };
  const title = String(args.title || '').trim();
  const explanation = String(args.explanation || '').trim();
  if (!title) return { error: 'Finding requires a short "title".' };
  if (!explanation) return { error: 'Finding requires an "explanation" in plain language.' };

  const sectionId = String(args.section_id || '').trim();
  if (sectionId && sectionIds && !sectionIds.includes(sectionId)) {
    return { error: `Unknown section_id "${sectionId}". Use an id from list_sections.` };
  }

  return {
    finding: {
      sectionId: sectionId || null,
      category: normalizeCategory(args.category),
      risk: normalizeRisk(args.risk),
      title,
      explanation,
      quote: String(args.quote || '').trim() || null,
    },
  };
}

export function sortFindings(findings) {
  return [...findings].sort((a, b) => RISK_ORDER[a.risk] - RISK_ORDER[b.risk]);
}

function deriveOverallRisk(findings) {
  if (findings.some((f) => f.risk === 'high')) return 'high';
  if (findings.some((f) => f.risk === 'medium')) return 'medium';
  return 'low';
}

// Builds the final canonical report from the finalize_report args plus the
// findings accumulated through record_finding. Tolerates a missing/partial
// finalize payload (fallbackSummary covers the case the model never finalized).
export function buildReport({ finalArgs, findings, meta, fallbackSummary }) {
  const args = finalArgs && typeof finalArgs === 'object' ? finalArgs : {};
  const summary = String(args.summary || '').trim() || fallbackSummary || 'No summary was produced.';
  const recommendations = Array.isArray(args.recommendations)
    ? args.recommendations.map((r) => String(r).trim()).filter(Boolean)
    : [];

  const sorted = sortFindings(findings).map((f, i) => ({ id: `f${i + 1}`, ...f }));

  return {
    version: 2,
    summary,
    overallRisk: RISK_LEVELS.includes(String(args.overall_risk || '').toLowerCase())
      ? String(args.overall_risk).toLowerCase()
      : deriveOverallRisk(sorted),
    findings: sorted,
    recommendations,
    meta: {
      source: meta?.source || 'text',
      url: meta?.url || null,
      title: meta?.title || null,
      sectionCount: meta?.sectionCount ?? null,
      wordCount: meta?.wordCount ?? null,
      // Every document that ended up in the analysis, including any the agent
      // fetched because the page referenced it.
      documents: Array.isArray(meta?.documents) ? meta.documents : [],
      model: meta?.model || null,
      finishedAt: meta?.finishedAt || new Date().toISOString(),
    },
  };
}
