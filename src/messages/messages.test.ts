import { describe, expect, it } from 'vitest';
import { errorsOf, validRecord } from '../../test/schema.ts';
import { replay } from '../record/reduce.ts';
import { fromMessages, messagesReader } from './messages.ts';
import { at, ask, first, exchanges } from '../../test/records/messages.ts';

describe('the Messages API reader', () => {
  it('writes a valid record that names the Messages API as its source', () => {
    const record = fromMessages(exchanges);
    expect(validRecord(record), errorsOf(validRecord)).toBe(true);
    expect(record.source).toEqual({ kind: 'messages' });
  });

  it('turns new messages into person turns, and responses into one agent turn until it ends', () => {
    const model = replay(fromMessages(exchanges));
    expect(model.turns.map((turn) => [turn.speaker.kind, turn.state])).toEqual([
      ['person', 'done'],
      ['agent', 'done'],
      ['person', 'done'],
      ['agent', 'failed'],
    ]);
    const answer = model.turns[1]!;
    expect(answer.said).toEqual([
      { response: 1, text: 'Let me check.' },
      { response: 2, text: 'It is 18°C and sunny.' },
    ]);
    expect(answer.steps.map((step) => [step.kind, step.tool?.name, step.slot, step.state])).toEqual([
      ['think', undefined, undefined, 'ok'],
      ['tool', 'get_weather', { response: 1, call: 1 }, 'ok'],
    ]);
    expect(answer).toMatchObject({
      usage: { input: 65, output: 18, cacheRead: 5 },
      model: 'claude-opus-5-5',
      provider: 'anthropic',
      finish: 'end_turn',
    });
  });

  it('ends a refused turn failed with the reason, and keeps tool inputs only with details', () => {
    const model = replay(fromMessages(exchanges));
    expect(model.turns[3]).toMatchObject({ state: 'failed', reason: 'refusal', finish: 'refusal' });
    expect(model.turns[1]!.steps[1]!.tool?.input).toBeUndefined();
    const detailed = replay(fromMessages(exchanges, { details: true }));
    expect(detailed.turns[1]!.steps[1]).toMatchObject({
      tool: { input: { city: 'Paris' } },
      detail: '18°C, sunny',
    });
  });

  it('reads a streamed response into the same events as the whole one', () => {
    const whole = messagesReader({ scrub: false });
    const streamed = messagesReader({ scrub: false });
    const sent = [...whole.request({ messages: [ask] }, at(0)), ...whole.response(first, at(2))];
    const events = [
      {
        type: 'message_start',
        message: {
          ...first,
          content: [],
          stop_reason: null,
          usage: { input_tokens: 20, cache_read_input_tokens: 5 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'The weather tool can answer this.' },
      },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Let me ' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'check.' } },
      { type: 'content_block_stop', index: 1 },
      {
        type: 'content_block_start',
        index: 2,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_weather', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'input_json_delta', partial_json: '{"city": "Pa' },
      },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'ris"}' } },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } },
      { type: 'message_stop' },
    ];
    const read = [
      ...streamed.request({ messages: [ask] }, at(0)),
      ...events.flatMap((event) => streamed.stream(event, at(2))),
    ];
    expect(replay(read)).toEqual(replay(sent));
  });

  it('opens an ask for a tool the app says is one, and starts a run for a tool that starts an agent', () => {
    const call = (id: string, name: string, input: object) => ({
      id: `msg_${id}`,
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id, name, input }],
      stop_reason: 'tool_use',
      usage: {},
    });
    const record = fromMessages(
      [
        {
          request: { messages: [{ role: 'user', content: 'Plan the trip' }] },
          response: call('t1', 'ask_person', { question: 'Train or plane?' }),
          at: at(1),
        },
        {
          request: {
            messages: [
              { role: 'user', content: 'Plan the trip' },
              { role: 'assistant', content: [] },
              { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Train' }] },
            ],
          },
          response: call('t2', 'research', { topic: 'Night trains' }),
          at: at(2),
        },
        {
          request: {
            messages: [
              { role: 'user', content: 'Plan the trip' },
              { role: 'assistant', content: [] },
              { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Train' }] },
              { role: 'assistant', content: [] },
              {
                role: 'user',
                content: [{ type: 'tool_result', tool_use_id: 't2', content: 'Two lines run.' }],
              },
            ],
          },
          response: {
            id: 'msg_end',
            role: 'assistant',
            content: [{ type: 'text', text: 'Take the night train.' }],
            stop_reason: 'end_turn',
            usage: {},
          },
          at: at(3),
        },
      ],
      {
        askOf: (tool) => (tool.name === 'ask_person' ? { says: String(tool.input.question) } : null),
        agentOf: (tool) =>
          tool.name === 'research' ? { title: `Research ${String(tool.input.topic)}` } : null,
      },
    );
    const model = replay(record);
    expect(model.asks[0]).toMatchObject({
      kind: 'question',
      says: 'Train or plane?',
      state: 'answered',
      answer: { text: 'Train' },
    });
    expect(model.runs[1]).toMatchObject({
      id: 'conversation/t2',
      title: 'Research Night trains',
      parent: 'conversation',
      state: 'done',
    });
  });
});
