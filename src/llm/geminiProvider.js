// Gemini implementation of the provider interface consumed by the agent
// orchestrator. Uses @google/genai chat sessions with function calling.

import { GoogleGenAI } from '@google/genai';

// Agent tools are declared in plain JSON Schema; Gemini wants uppercase Type
// enums, so convert recursively.
function toGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type' && typeof value === 'string') {
      out.type = value.toUpperCase();
    } else if (key === 'properties' && value && typeof value === 'object') {
      out.properties = Object.fromEntries(
        Object.entries(value).map(([name, sub]) => [name, toGeminiSchema(sub)])
      );
    } else if (key === 'items') {
      out.items = toGeminiSchema(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function toResponse(result) {
  const toolCalls = (result.functionCalls || []).map((call, i) => ({
    id: call.id || `call_${i}`,
    name: call.name,
    args: call.args || {},
  }));
  return { text: result.text || '', toolCalls };
}

export function createGeminiProvider({ apiKey, model }) {
  if (!apiKey) {
    throw new Error('Missing Gemini API key. Add one in the extension settings.');
  }
  const ai = new GoogleGenAI({ apiKey });

  return {
    name: 'gemini',
    model,

    createSession({ systemPrompt, tools, temperature = 0.2 }) {
      const chat = ai.chats.create({
        model,
        config: {
          systemInstruction: systemPrompt,
          temperature,
          tools: [
            {
              functionDeclarations: tools.map((t) => ({
                name: t.name,
                description: t.description,
                parameters: toGeminiSchema(t.parameters),
              })),
            },
          ],
        },
      });

      return {
        async send(text) {
          return toResponse(await chat.sendMessage({ message: text }));
        },

        async sendToolResults(results) {
          const parts = results.map((r) => ({
            functionResponse: {
              id: r.id,
              name: r.name,
              response: { result: r.output },
            },
          }));
          return toResponse(await chat.sendMessage({ message: parts }));
        },
      };
    },
  };
}
