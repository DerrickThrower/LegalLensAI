// Provider factory. The agent core only ever sees the provider interface:
//   provider.createSession({ systemPrompt, tools, temperature })
//     → { send(text), sendToolResults(results) } each resolving { text, toolCalls }
// Adding a new backend (e.g. Anthropic Claude) means one new file here plus a
// case below — nothing in src/agent/ or the UI changes.

import { createGeminiProvider } from './geminiProvider';

export const SUPPORTED_MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (fast, default)' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (deeper analysis)' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
];

export const DEFAULT_MODEL = 'gemini-2.5-flash';

export function createProvider(settings) {
  const providerName = settings.provider || 'gemini';
  switch (providerName) {
    case 'gemini':
      return createGeminiProvider({
        apiKey: settings.apiKey,
        model: settings.model || DEFAULT_MODEL,
      });
    default:
      throw new Error(`Unknown LLM provider "${providerName}".`);
  }
}
