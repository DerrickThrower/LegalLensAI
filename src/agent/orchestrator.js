// The agent loop. Provider-agnostic: any object implementing
// createSession({ systemPrompt, tools, temperature }) →
//   { send(text) / sendToolResults(results) → { text, toolCalls } }
// can drive it (see src/llm/ for the Gemini implementation and the test suite
// for a scripted mock).

import { segmentDocument, documentStats } from './chunker';
import { createToolRegistry } from './tools';
import { buildReport } from './schema';
import { buildSystemPrompt, buildKickoffMessage, NUDGE_FINALIZE } from './prompts';

const MIN_DOC_CHARS = 200;

export class AnalysisError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AnalysisError';
    this.code = code || 'ANALYSIS_FAILED';
  }
}

export async function runAnalysis({ text, meta = {}, provider, onProgress = () => {}, maxTurns = 30 }) {
  if (!text || text.trim().length < MIN_DOC_CHARS) {
    throw new AnalysisError(
      'This does not look like a full legal document. Provide at least a few paragraphs of text.',
      'DOCUMENT_TOO_SHORT'
    );
  }

  onProgress({ phase: 'chunking', detail: 'Segmenting document' });
  const sections = segmentDocument(text);
  const stats = documentStats(sections);
  const registry = createToolRegistry(sections, { onProgress });

  const session = provider.createSession({
    systemPrompt: buildSystemPrompt(),
    tools: registry.declarations,
    temperature: 0.2,
  });

  onProgress({ phase: 'starting', detail: 'Starting analysis agent' });
  let response = await session.send(buildKickoffMessage({ meta, stats }));

  let nudged = false;
  let lastText = '';
  for (let turn = 0; turn < maxTurns; turn++) {
    if (response.text) lastText = response.text;

    const toolCalls = response.toolCalls || [];
    if (toolCalls.length === 0) {
      if (registry.isFinalized() || nudged) break;
      // Model produced prose instead of finishing — nudge it once toward the tool.
      nudged = true;
      response = await session.send(NUDGE_FINALIZE);
      continue;
    }

    const results = toolCalls.map((call) => {
      const handler = registry.handlers[call.name];
      let output;
      if (!handler) {
        output = { error: `Unknown tool "${call.name}".` };
      } else {
        try {
          output = handler(call.args);
        } catch (err) {
          output = { error: `Tool failed: ${err.message}` };
        }
      }
      return { id: call.id, name: call.name, output };
    });

    if (registry.isFinalized()) break;
    response = await session.sendToolResults(results);
  }

  return buildReport({
    finalArgs: registry.getFinalArgs(),
    findings: registry.getFindings(),
    fallbackSummary: lastText ? lastText.slice(0, 600) : null,
    meta: {
      ...meta,
      sectionCount: stats.sectionCount,
      wordCount: stats.wordCount,
      finishedAt: new Date().toISOString(),
    },
  });
}
