import type { RunEvent, RunRecord } from '../../src/record/events.ts';

export interface Twin {
  folder: string;
  ids: string;
  minute: number;
  thoughts: number;
  firstDone: 'read' | 'test';
  refused?: boolean;
}

export function twin(options: Twin): RunRecord {
  const { folder, ids, minute } = options;
  const at = (second: number) =>
    `2026-01-15T12:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000Z`;
  const run = `${ids}-run`;
  const agent = `${ids}-agent`;
  const read: RunEvent = {
    type: 'step.ended',
    at: at(6),
    step: `${ids}-toolu-read`,
    state: 'ok',
    detail: `export const total = 1;\n// ${folder}/apps/total.ts`,
  };
  const test: RunEvent = {
    type: 'step.ended',
    at: at(7),
    step: `${ids}-toolu-test`,
    state: 'failed',
    exit: 1,
    detail: `FAIL ${folder}/apps/total.test.ts`,
  };
  const results = options.firstDone === 'read' ? [read, test] : [test, read];
  const events: RunEvent[] = [
    {
      type: 'run.started',
      at: at(0),
      run: { id: run, title: 'Fix the basket total', cwd: folder, model: 'claude-opus-5-5' },
    },
    {
      type: 'turn.started',
      at: at(1),
      turn: { id: `${ids}-ask`, run, speaker: { kind: 'person', name: 'Robin' } },
    },
    { type: 'turn.text', at: at(1), turn: `${ids}-ask`, text: 'Why is the total wrong?', mode: 'replace' },
    { type: 'turn.ended', at: at(1), turn: `${ids}-ask`, state: 'done' },
    { type: 'turn.started', at: at(2), turn: { id: agent, run, speaker: { kind: 'agent', name: 'Claude' } } },
    ...Array.from({ length: options.thoughts }, (_, n): RunEvent[] => [
      {
        type: 'step.started',
        at: at(2),
        turn: agent,
        step: { id: `${ids}-think-${n}`, kind: 'think', label: 'Thought' },
      },
      { type: 'step.ended', at: at(3), step: `${ids}-think-${n}`, state: 'ok' },
    ]).flat(),
    {
      type: 'step.started',
      at: at(4),
      turn: agent,
      step: {
        id: `${ids}-toolu-read`,
        kind: 'read',
        label: 'Read apps/total.ts',
        tool: { name: 'Read', call: `${ids}-toolu-read`, input: { file_path: `${folder}/apps/total.ts` } },
        slot: { response: 1, call: 1 },
      },
    },
    {
      type: 'step.started',
      at: at(5),
      turn: agent,
      step: {
        id: `${ids}-toolu-test`,
        kind: 'command',
        label: 'Ran npm test',
        tool: { name: 'Bash', call: `${ids}-toolu-test`, input: { command: `cd ${folder} && npm test` } },
        slot: { response: 1, call: 2 },
      },
    },
    {
      type: 'turn.usage',
      at: at(5),
      turn: agent,
      response: 1,
      id: `${ids}-msg-1`,
      model: 'claude-opus-5-5',
      provider: 'anthropic',
      finish: 'tool_use',
      usage: { input: 100 + minute, output: 20 },
    },
    ...results,
    {
      type: 'turn.text',
      at: at(8),
      turn: agent,
      text: 'The coupon is applied twice.',
      mode: 'append',
      response: 2,
    },
    {
      type: 'turn.usage',
      at: at(8),
      turn: agent,
      response: 2,
      id: `${ids}-msg-2`,
      model: 'claude-opus-5-5',
      provider: 'anthropic',
      finish: options.refused ? 'refusal' : 'end_turn',
      usage: { input: 300 + minute, output: 40 },
    },
    options.refused
      ? { type: 'turn.ended', at: at(9), turn: agent, state: 'failed', reason: 'refusal' }
      : { type: 'turn.ended', at: at(9), turn: agent, state: 'done' },
    { type: 'run.state', at: at(9), run, state: 'done' },
  ];
  return { version: 1, source: { kind: 'hand', version: ids }, title: `Run ${ids}`, events };
}
