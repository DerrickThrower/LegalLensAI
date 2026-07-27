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

// Tool outputs carry `{ error }` when a handler rejected the call. Gemini
// treats "output" and "error" as reserved keys; any other shape is taken as
// the whole response being the output, which would bury a tool error inside a
// success payload.
function toFunctionResponsePayload(output) {
  if (output && typeof output === 'object' && output.error) return { error: output };
  return { output };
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

      // Maps the id the agent core sees onto the id the model actually issued.
      // The Gemini Developer API does not populate functionCall.id, so the
      // core gets a synthetic handle for correlation — but only a real,
      // model-issued id may be echoed back, since the API matches
      // functionResponse.id against the originating call.
      const modelCallIds = new Map();

      const toResponse = (result) => {
        modelCallIds.clear();
        const toolCalls = (result.functionCalls || []).map((call, i) => {
          const id = call.id || `call_${i}`;
          modelCallIds.set(id, call.id || null);
          return { id, name: call.name, args: call.args || {} };
        });
        return { text: result.text || '', toolCalls };
      };

      return {
        async send(text) {
          return toResponse(await chat.sendMessage({ message: text }));
        },

        async sendToolResults(results) {
          const parts = results.map((r) => {
            const functionResponse = {
              name: r.name,
              response: toFunctionResponsePayload(r.output),
            };
            const modelId = modelCallIds.get(r.id);
            if (modelId) functionResponse.id = modelId;
            return { functionResponse };
          });
          return toResponse(await chat.sendMessage({ message: parts }));
        },
      };
    },
  };
}
