// The provider is the one layer that talks to a vendor SDK, so it is tested
// against a fake `chats.create` rather than the network. What matters here is
// the wire shape: the Gemini API matches functionResponse.id against the
// originating call, so echoing an id the model never issued is a protocol
// error, not a cosmetic one.

// `mock`-prefixed so jest's hoisted factory is allowed to close over them.
const mockSendMessage = jest.fn();
const mockCreate = jest.fn(() => ({ sendMessage: mockSendMessage }));

jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn(() => ({ chats: { create: mockCreate } })),
}));

const { createGeminiProvider } = require('../geminiProvider');

const TOOLS = [
  {
    name: 'read_section',
    description: 'Read a section.',
    parameters: {
      type: 'object',
      properties: { section_id: { type: 'string' } },
      required: ['section_id'],
    },
  },
];

function newSession() {
  const provider = createGeminiProvider({ apiKey: 'k', model: 'gemini-2.5-flash' });
  return provider.createSession({ systemPrompt: 'sys', tools: TOOLS, temperature: 0.2 });
}

function lastFunctionResponses() {
  const { message } = mockSendMessage.mock.calls.at(-1)[0];
  return message.map((part) => part.functionResponse);
}

beforeEach(() => {
  mockSendMessage.mockReset();
  mockCreate.mockClear();
});

describe('createGeminiProvider', () => {
  test('requires an API key', () => {
    expect(() => createGeminiProvider({ apiKey: '', model: 'm' })).toThrow(/API key/);
  });

  test('converts JSON Schema types to Gemini uppercase enums', () => {
    newSession();
    const declaration = mockCreate.mock.calls[0][0].config.tools[0].functionDeclarations[0];
    expect(declaration.name).toBe('read_section');
    expect(declaration.parameters.type).toBe('OBJECT');
    expect(declaration.parameters.properties.section_id.type).toBe('STRING');
    expect(declaration.parameters.required).toEqual(['section_id']);
  });

  test('surfaces text and tool calls, synthesizing a handle when the model gives no id', async () => {
    mockSendMessage.mockResolvedValue({
      text: 'thinking',
      functionCalls: [{ name: 'read_section', args: { section_id: 's1' } }],
    });

    const session = newSession();
    const response = await session.send('go');

    expect(response.text).toBe('thinking');
    expect(response.toolCalls).toEqual([{ id: 'call_0', name: 'read_section', args: { section_id: 's1' } }]);
  });

  test('omits functionResponse.id when the model never issued one', async () => {
    mockSendMessage.mockResolvedValue({
      functionCalls: [{ name: 'read_section', args: {} }],
    });
    const session = newSession();
    const { toolCalls } = await session.send('go');

    mockSendMessage.mockResolvedValue({ text: 'done', functionCalls: [] });
    await session.sendToolResults([{ id: toolCalls[0].id, name: 'read_section', output: { text: 'body' } }]);

    const [functionResponse] = lastFunctionResponses();
    expect(functionResponse).not.toHaveProperty('id');
    expect(functionResponse.name).toBe('read_section');
    expect(functionResponse.response).toEqual({ output: { text: 'body' } });
  });

  test('echoes the real id when the model issued one', async () => {
    mockSendMessage.mockResolvedValue({
      functionCalls: [{ id: 'srv-42', name: 'read_section', args: {} }],
    });
    const session = newSession();
    const { toolCalls } = await session.send('go');
    expect(toolCalls[0].id).toBe('srv-42');

    mockSendMessage.mockResolvedValue({ text: '', functionCalls: [] });
    await session.sendToolResults([{ id: 'srv-42', name: 'read_section', output: { ok: true } }]);

    expect(lastFunctionResponses()[0].id).toBe('srv-42');
  });

  test('reports tool failures under the reserved "error" key', async () => {
    mockSendMessage.mockResolvedValue({ functionCalls: [{ name: 'read_section', args: {} }] });
    const session = newSession();
    const { toolCalls } = await session.send('go');

    mockSendMessage.mockResolvedValue({ text: '', functionCalls: [] });
    await session.sendToolResults([
      { id: toolCalls[0].id, name: 'read_section', output: { error: 'Unknown section_id' } },
    ]);

    const [functionResponse] = lastFunctionResponses();
    expect(functionResponse.response).toEqual({ error: { error: 'Unknown section_id' } });
    expect(functionResponse.response.output).toBeUndefined();
  });

  test('does not leak ids across turns', async () => {
    mockSendMessage.mockResolvedValue({ functionCalls: [{ id: 'srv-1', name: 'read_section', args: {} }] });
    const session = newSession();
    await session.send('go');

    // Next turn the model stops supplying ids; the stale one must not be reused.
    mockSendMessage.mockResolvedValue({ functionCalls: [{ name: 'read_section', args: {} }] });
    await session.sendToolResults([{ id: 'srv-1', name: 'read_section', output: {} }]);

    mockSendMessage.mockResolvedValue({ text: '', functionCalls: [] });
    await session.sendToolResults([{ id: 'call_0', name: 'read_section', output: {} }]);

    expect(lastFunctionResponses()[0]).not.toHaveProperty('id');
  });
});
