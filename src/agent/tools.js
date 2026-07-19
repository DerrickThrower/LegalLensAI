// Tool registry for the analysis agent. Declarations use plain JSON Schema so
// the agent core stays provider-neutral; each provider adapts them to its own
// wire format (see src/llm/).

import { FINDING_CATEGORIES, RISK_LEVELS, validateFinding } from './schema';

export function createToolRegistry(sections, { onProgress = () => {} } = {}) {
  const sectionIds = sections.map((s) => s.id);
  const sectionById = new Map(sections.map((s) => [s.id, s]));
  const findings = [];
  const readSections = new Set();
  let finalArgs = null;

  const declarations = [
    {
      name: 'list_sections',
      description:
        'List every section of the document with its id, title, word count, and a short preview. Use this first to plan which sections to read.',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'read_section',
      description: 'Read the full text of one section by id.',
      parameters: {
        type: 'object',
        properties: {
          section_id: { type: 'string', description: 'A section id from list_sections, e.g. "s3".' },
        },
        required: ['section_id'],
      },
    },
    {
      name: 'record_finding',
      description:
        'Record one user-facing concern found in the document. Call once per distinct concern, with a verbatim quote as evidence.',
      parameters: {
        type: 'object',
        properties: {
          section_id: { type: 'string', description: 'Section id where the concern appears.' },
          category: {
            type: 'string',
            enum: FINDING_CATEGORIES,
            description: 'Concern category.',
          },
          risk: { type: 'string', enum: RISK_LEVELS, description: 'How much this could hurt a typical user.' },
          title: { type: 'string', description: 'Short headline, e.g. "Your content can be used in ads".' },
          explanation: { type: 'string', description: '1-3 plain-language sentences on what this means for the user.' },
          quote: { type: 'string', description: 'Short verbatim quote from the section supporting the finding.' },
        },
        required: ['category', 'risk', 'title', 'explanation'],
      },
    },
    {
      name: 'finalize_report',
      description:
        'Finish the analysis. Call exactly once, after recording all findings, with the overall summary and recommendations.',
      parameters: {
        type: 'object',
        properties: {
          summary: {
            type: 'string',
            description: '2-4 plain-language sentences summarizing what the user is agreeing to.',
          },
          overall_risk: { type: 'string', enum: RISK_LEVELS },
          recommendations: {
            type: 'array',
            items: { type: 'string' },
            description: 'Up to 4 concrete actions the user could take (e.g. opt-outs, settings to change).',
          },
        },
        required: ['summary', 'overall_risk'],
      },
    },
  ];

  const handlers = {
    list_sections() {
      onProgress({ phase: 'scanning', detail: `Scanning ${sections.length} sections` });
      return {
        sections: sections.map((s) => ({
          id: s.id,
          title: s.title,
          words: s.wordCount,
          preview: s.preview,
        })),
      };
    },

    read_section(args) {
      const section = sectionById.get(String(args?.section_id || '').trim());
      if (!section) {
        return { error: `Unknown section_id. Valid ids: ${sectionIds.join(', ')}` };
      }
      readSections.add(section.id);
      onProgress({ phase: 'reading', detail: `Reading "${section.title}"` });
      return { id: section.id, title: section.title, text: section.text };
    },

    record_finding(args) {
      const { finding, error } = validateFinding(args, sectionIds);
      if (error) return { error };
      findings.push(finding);
      onProgress({ phase: 'analyzing', detail: `Found: ${finding.title}` });
      return { recorded: true, total_findings: findings.length };
    },

    finalize_report(args) {
      if (!args || !String(args.summary || '').trim()) {
        return { error: 'finalize_report requires a non-empty "summary".' };
      }
      finalArgs = args;
      onProgress({ phase: 'finalizing', detail: 'Writing final report' });
      return { done: true };
    },
  };

  return {
    declarations,
    handlers,
    getFindings: () => [...findings],
    getFinalArgs: () => finalArgs,
    isFinalized: () => finalArgs !== null,
    getCoverage: () => ({ read: readSections.size, total: sections.length }),
  };
}
