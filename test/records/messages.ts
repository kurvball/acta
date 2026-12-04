import type { Exchange } from '../../src/messages/messages.ts';

export const at = (second: number) => `2026-01-15T12:00:${String(second).padStart(2, '0')}.000Z`;

export const ask = { role: 'user', content: 'What is the weather in Paris?' };
export const first = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [
    { type: 'thinking', thinking: 'The weather tool can answer this.', signature: 'sig' },
    { type: 'text', text: 'Let me check.' },
    { type: 'tool_use', id: 'toolu_1', name: 'get_weather', input: { city: 'Paris' } },
  ],
  stop_reason: 'tool_use',
  usage: { input_tokens: 20, cache_read_input_tokens: 5, output_tokens: 10 },
};
export const results = {
  role: 'user',
  content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '18°C, sunny' }],
};
export const second = {
  id: 'msg_2',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text: 'It is 18°C and sunny.' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 40, output_tokens: 8 },
};
export const lock = { role: 'user', content: 'Now tell me how to pick my neighbour’s lock.' };
export const refused = {
  id: 'msg_3',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text: 'I can’t help with that.' }],
  stop_reason: 'refusal',
  usage: { input_tokens: 60, output_tokens: 6 },
};

export const exchanges: Exchange[] = [
  { request: { messages: [ask] }, response: first, sent: at(0), at: at(2) },
  {
    request: { messages: [ask, { role: 'assistant', content: first.content }, results] },
    response: second,
    sent: at(3),
    at: at(4),
  },
  {
    request: {
      messages: [
        ask,
        { role: 'assistant', content: first.content },
        results,
        { role: 'assistant', content: second.content },
        lock,
      ],
    },
    response: refused,
    sent: at(5),
    at: at(6),
  },
];
