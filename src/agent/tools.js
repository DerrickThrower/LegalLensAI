// Tool registry for the analysis agent. Declarations use plain JSON Schema so
// the agent core stays provider-neutral; each provider adapts them to its own
// wire format (see src/llm/).
//
// The document set is not fixed at construction: a ToS routinely incorporates
// a separate privacy or cookie policy by reference, and the agent can pull
// those in mid-run, which is why the section store is mutable.

import { FINDING_CATEGORIES, RISK_LEVELS, validateFinding } from './schema';
import { segmentDocument } from './chunker';

// A fetched document that adds nothing is more likely a redirect to a login
// page than a real policy.
const MIN_FETCHED_DOC_CHARS = 200;

export function createToolRegistry(
  initialSections,
  { onProgress = () => {}, linkedDocuments = [], fetchDocument = null } = {}
) {
  const sections = [...initialSections];
  const sectionById = new Map(sections.map((s) => [s.id, s]));
  const findings = [];
  const readSections = new Set();
  const fetchedUrls = new Set();
  const documents = [{ title: 'The page being analyzed', url: null }];
  let finalArgs = null;

  // Only offer retrieval when the host actually wired up a fetcher and the
  // page had candidates — pasted text has neither, and advertising a tool the
  // model cannot usefully call just invites failed calls.
  const canFetch = typeof fetchDocument === 'function' && linkedDocuments.length > 0;

  const declarations = [
    {
      name: 'list_sections',
      description:
        'List every section currently loaded, with its id, title, word count, and a short preview. Use this first to plan which sections to read, and again after fetching a linked document.',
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
          category: { type: 'string', enum: FINDING_CATEGORIES, description: 'Concern category.' },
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

  if (canFetch) {
    declarations.push(
      {
        name: 'list_linked_documents',
        description:
          'List companion legal documents linked from this page (privacy policy, cookie policy, and similar) that have not been loaded yet.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'fetch_linked_document',
        description:
          'Load a linked document into the analysis. Its sections are appended and become readable with read_section. Fetch a document when the text you are reading defers to it — e.g. "as described in our Privacy Policy".',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'A url from list_linked_documents.' },
          },
          required: ['url'],
        },
      }
    );
  }

  const handlers = {
    list_sections() {
      onProgress({ phase: 'scanning', detail: `Scanning ${sections.length} sections` });
      return {
        sections: sections.map((s) => ({
          id: s.id,
          title: s.title,
          words: s.wordCount,
          preview: s.preview,
          document: s.document || documents[0].title,
        })),
      };
    },

    read_section(args) {
      const section = sectionById.get(String(args?.section_id || '').trim());
      if (!section) {
        return { error: `Unknown section_id. Valid ids: ${sections.map((s) => s.id).join(', ')}` };
      }
      readSections.add(section.id);
      onProgress({ phase: 'reading', detail: `Reading "${section.title}"` });
      return { id: section.id, title: section.title, text: section.text };
    },

    record_finding(args) {
      const { finding, error } = validateFinding(args, sections.map((s) => s.id));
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

    list_linked_documents() {
      const available = linkedDocuments.filter((doc) => !fetchedUrls.has(doc.url));
      return {
        documents: available.map((doc) => ({ url: doc.url, label: doc.label })),
        note: available.length
          ? 'Fetch a document only if the text you are analyzing depends on it.'
          : 'All linked documents have been loaded.',
      };
    },

    async fetch_linked_document(args) {
      const url = String(args?.url || '').trim();
      // The model may only fetch what the page actually linked to — it does not
      // get to invent a url for the host to retrieve.
      const candidate = linkedDocuments.find((doc) => doc.url === url);
      if (!candidate) {
        return {
          error: `"${url}" is not one of this page's linked documents. Call list_linked_documents for the available urls.`,
        };
      }
      if (fetchedUrls.has(url)) {
        return { error: 'That document is already loaded. Use list_sections to see its sections.' };
      }

      onProgress({ phase: 'fetching', detail: `Fetching "${candidate.label}"` });

      let fetched;
      try {
        fetched = await fetchDocument(url);
      } catch (err) {
        return { error: `Could not load that document: ${err.message}` };
      }
      if (!fetched || fetched.error) {
        return { error: fetched?.error || 'Could not load that document.' };
      }
      if (!fetched.text || fetched.text.trim().length < MIN_FETCHED_DOC_CHARS) {
        // Mark it fetched anyway so the model does not retry in a loop.
        fetchedUrls.add(url);
        return { error: 'That document had no readable text.' };
      }

      fetchedUrls.add(url);
      const title = fetched.title || candidate.label;
      const added = segmentDocument(fetched.text, { idOffset: sections.length });
      for (const section of added) {
        section.document = title;
        sections.push(section);
        sectionById.set(section.id, section);
      }
      documents.push({ title, url });

      return {
        loaded: title,
        added_sections: added.map((s) => ({ id: s.id, title: s.title, words: s.wordCount })),
      };
    },
  };

  return {
    declarations,
    handlers,
    getFindings: () => [...findings],
    getFinalArgs: () => finalArgs,
    isFinalized: () => finalArgs !== null,
    getSections: () => [...sections],
    getDocuments: () => [...documents],
    getCoverage: () => ({ read: readSections.size, total: sections.length }),
  };
}
