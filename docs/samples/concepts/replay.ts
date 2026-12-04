import { replay, type RunRecord } from '@kurvball/acta';

const record: RunRecord = {
  version: 1,
  source: { kind: 'hand' },
  events: [
    { type: 'run.started', at: '2026-01-15T12:00:00Z', run: { id: 'r1', title: 'Fix the basket total' } },
    {
      type: 'turn.started',
      at: '2026-01-15T12:00:01Z',
      turn: { id: 't1', run: 'r1', speaker: { kind: 'agent', name: 'Claude' } },
    },
    {
      type: 'step.started',
      at: '2026-01-15T12:00:02Z',
      turn: 't1',
      step: { id: 's1', kind: 'read', label: 'Read total.ts' },
    },
    { type: 'step.ended', at: '2026-01-15T12:00:04Z', step: 's1', state: 'ok' },
    { type: 'turn.text', at: '2026-01-15T12:00:05Z', turn: 't1', text: 'Found it.', mode: 'append' },
    { type: 'turn.ended', at: '2026-01-15T12:00:06Z', turn: 't1', state: 'done' },
  ],
};

const moment = replay(record, '2026-01-15T12:00:03Z');
const turn = moment.turns[0]!;
console.log(turn.state, turn.steps[0]!.state, JSON.stringify(turn.text));
