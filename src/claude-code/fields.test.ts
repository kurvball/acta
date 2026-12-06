import { describe, expect, it } from 'vitest';
import type { RunEvent } from '../record/events.ts';
import { replay } from '../record/reduce.ts';
import { stepLabelOf } from './tools.ts';
import { fromClaudeCode } from './transcript.ts';

const at = (second: number) => `2026-01-15T12:00:${String(second).padStart(2, '0')}.000Z`;
const base = { sessionId: 's1', version: '2.1.0', cwd: '/home/robin/shop' };

const person = (second: number, text: string) => ({
  ...base,
  type: 'user',
  uuid: `u${second}`,
  timestamp: at(second),
  message: { role: 'user', content: text },
});

const assistant = (second: number, id: string, block: object, extra: object = {}) => ({
  ...base,
  type: 'assistant',
  uuid: `a${second}`,
  timestamp: at(second),
  message: { id, role: 'assistant', model: 'claude-opus-5-5', content: [block], ...extra },
});

const result = (second: number, call: string, content: string, extra: object = {}) => ({
  ...base,
  type: 'user',
  uuid: `r${second}`,
  timestamp: at(second),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content, ...extra }] },
});

const usage = {
  input_tokens: 10,
  cache_read_input_tokens: 100,
  cache_creation_input_tokens: 5,
  output_tokens: 7,
};

const lines = [
  person(1, 'Fix the total'),
  assistant(2, 'm1', { type: 'thinking', thinking: '' }),
  assistant(3, 'm1', {
    type: 'tool_use',
    id: 'call-read',
    name: 'Read',
    input: { file_path: '/home/robin/shop/total.ts' },
  }),
  assistant(4, 'm1', { type: 'text', text: 'Reading and testing.' }),
  assistant(
    5,
    'm1',
    { type: 'tool_use', id: 'call-test', name: 'Bash', input: { command: 'npm test' } },
    { stop_reason: 'tool_use', usage },
  ),
  result(6, 'call-test', 'Exit code 2\nFAIL total.test.ts', { is_error: true }),
  result(7, 'call-read', 'export const total = 1;'),
  assistant(8, 'm2', {
    type: 'tool_use',
    id: 'call-edit',
    name: 'Edit',
    input: { file_path: '/home/robin/shop/total.ts', old_string: 'a', new_string: 'b' },
  }),
  {
    ...result(9, 'call-edit', 'Edited'),
    toolUseResult: { structuredPatch: [{ lines: ['+one', '-two', ' three', '+four'] }] },
  },
  assistant(
    10,
    'm3',
    { type: 'text', text: 'Fixed.' },
    { stop_reason: 'end_turn', usage: { input_tokens: 20, output_tokens: 3 } },
  ),
];

const eventsOf = <T extends RunEvent['type']>(events: RunEvent[], type: T) =>
  events.filter((event): event is Extract<RunEvent, { type: T }> => event.type === type);

describe('what the transcript reader records of each call', () => {
  it('records the folder, each tool call with its slot, and the text of each response', () => {
    const record = fromClaudeCode(lines);
    const [run] = eventsOf(record.events, 'run.started');
    expect(run?.run.cwd).toBe('~/shop');
    const steps = eventsOf(record.events, 'step.started').filter((event) => event.step.kind !== 'think');
    expect(steps.map((event) => [event.step.tool?.name, event.step.slot])).toEqual([
      ['Read', { response: 1, call: 1 }],
      ['Bash', { response: 1, call: 2 }],
      ['Edit', { response: 2, call: 1 }],
    ]);
    expect(steps[0]?.step.tool).toEqual({ name: 'Read', call: 'call-read' });
    const turn = replay(record).turns[1]!;
    expect(turn.said).toEqual([
      { response: 1, text: 'Reading and testing.' },
      { response: 3, text: '\n\nFixed.' },
    ]);
  });

  it('keeps tool inputs only with details', () => {
    const steps = eventsOf(fromClaudeCode(lines, { details: true }).events, 'step.started');
    expect(steps.find((event) => event.step.tool?.name === 'Bash')?.step.tool?.input).toEqual({
      command: 'npm test',
    });
  });

  it('records usage per call, cached tokens counted in the input, with the model, provider and finish', () => {
    const turn = replay(fromClaudeCode(lines)).turns[1]!;
    expect(turn.calls?.map((call) => [call.response, call.id, call.finish, call.usage])).toEqual([
      [1, 'm1', 'tool_use', { input: 115, output: 7, cacheRead: 100, cacheWrite: 5 }],
      [3, 'm3', 'end_turn', { input: 20, output: 3 }],
    ]);
    expect(turn).toMatchObject({
      usage: { input: 135, output: 10, cacheRead: 100, cacheWrite: 5 },
      model: 'claude-opus-5-5',
      provider: 'anthropic',
      finish: 'end_turn',
    });
  });

  it('records a failed command’s exit code and the lines an edit added and removed', () => {
    const steps = replay(fromClaudeCode(lines)).turns[1]!.steps;
    expect(steps.find((step) => step.tool?.name === 'Bash')).toMatchObject({ state: 'failed', exit: 2 });
    expect(steps.find((step) => step.tool?.name === 'Edit')?.files).toEqual([
      { path: '~/shop/total.ts', change: 'changed', added: 2, removed: 1 },
    ]);
  });

  it('ends a refused turn failed, and a run that hit its turn limit with that reason', () => {
    const refused = replay(
      fromClaudeCode([
        person(1, 'Do the thing'),
        assistant(
          2,
          'm1',
          { type: 'text', text: 'I can’t help with that.' },
          { stop_reason: 'refusal', usage },
        ),
      ]),
    );
    expect(refused.turns[1]).toMatchObject({ state: 'failed', reason: 'refusal', finish: 'refusal' });
    const limited = replay(
      fromClaudeCode([
        person(1, 'Go'),
        assistant(2, 'm1', { type: 'text', text: 'Working' }),
        { ...base, type: 'result', subtype: 'error_max_turns', is_error: true, timestamp: at(3) },
      ]),
    );
    expect(limited.turns[1]).toMatchObject({ state: 'failed', reason: 'max-turns' });
    expect(limited.runs[0]).toMatchObject({ state: 'failed', reason: 'max-turns' });
  });

  it('counts a new file’s lines, and takes a sub-agent’s folder from its own lines', () => {
    const record = fromClaudeCode(
      [
        person(1, 'Write it'),
        assistant(2, 'm1', {
          type: 'tool_use',
          id: 'call-write',
          name: 'Write',
          input: { file_path: '/home/robin/shop/notes.txt', content: 'one\ntwo\n' },
        }),
        { ...result(3, 'call-write', 'Created'), toolUseResult: { type: 'create' } },
        assistant(4, 'm2', {
          type: 'tool_use',
          id: 'call-task',
          name: 'Task',
          input: { description: 'Look around', prompt: 'Look around.' },
        }),
        { ...result(6, 'call-task', 'Seen.'), toolUseResult: { agentId: 'z' } },
      ],
      { subagents: { z: [{ ...person(5, 'Look around.'), cwd: '/home/robin/shop-tree' }] } },
    );
    const write = replay(record).turns[1]!.steps.find((step) => step.tool?.name === 'Write');
    expect(write?.files).toEqual([{ path: '~/shop/notes.txt', change: 'added', added: 2, removed: 0 }]);
    expect(eventsOf(record.events, 'run.started').map((event) => event.run.cwd)).toEqual([
      '~/shop',
      '~/shop-tree',
    ]);
  });

  it('records a todo list, a multiple-choice answer and a compaction from a transcript', () => {
    const record = fromClaudeCode([
      person(1, 'Plan it'),
      assistant(2, 'm1', {
        type: 'tool_use',
        id: 'call-todo',
        name: 'TodoWrite',
        input: { todos: [{ content: 'Read', status: 'completed', activeForm: 'Reading' }] },
      }),
      result(3, 'call-todo', 'Todos updated'),
      assistant(4, 'm2', {
        type: 'tool_use',
        id: 'call-ask',
        name: 'AskUserQuestion',
        input: {
          questions: [
            { question: 'Which?', options: [{ label: 'A, then B' }, { label: 'B' }], multiSelect: true },
          ],
        },
      }),
      { ...result(5, 'call-ask', 'Answered'), toolUseResult: { answers: { 'Which?': 'A, then B, B' } } },
      {
        ...base,
        type: 'system',
        subtype: 'compact_boundary',
        timestamp: at(6),
        compactMetadata: { trigger: 'manual', preTokens: 900 },
      },
    ]);
    const model = replay(record);
    expect(model.runs[0]?.todos).toEqual([{ text: 'Read', state: 'done', doing: 'Reading' }]);
    expect(model.asks[0]).toMatchObject({
      kind: 'question',
      multiple: true,
      answer: { choices: ['1', '2'] },
    });
    expect(model.runs[0]?.compactions).toEqual([{ trigger: 'manual', before: 900, at: at(6) }]);
  });

  it('labels a step by its path inside the run’s folder, a Windows folder included', () => {
    const windows = 'C:\\Users\\ada\\shop';
    expect(stepLabelOf('Read', { file_path: `${windows}\\src\\a.ts` }, windows)).toBe('Read src\\a.ts');
    expect(stepLabelOf('Read', { file_path: 'C:/Users/ada/shop/src/a.ts' }, 'C:/Users/ada/shop/')).toBe(
      'Read src/a.ts',
    );
    expect(stepLabelOf('Read', { file_path: '/srv/shop2/a.ts' }, '/srv/shop')).toBe('Read /srv/shop2/a.ts');
  });
});
