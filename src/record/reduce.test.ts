import { describe, expect, it } from 'vitest';
import { errorsOf, validRecord } from '../../test/schema.ts';
import type { RunRecord, RunEvent } from './events.ts';
import { emptyModel } from './model.ts';
import { combine, reduce, replay, span } from './reduce.ts';

const at = (second: number) => `2026-01-15T12:00:${String(second).padStart(2, '0')}.000Z`;

const events: RunEvent[] = [
  { type: 'run.started', at: at(0), run: { id: 'r', title: 'Fix the total' } },
  {
    type: 'turn.started',
    at: at(1),
    turn: { id: 't', run: 'r', speaker: { kind: 'agent', name: 'Claude' } },
  },
  { type: 'turn.activity', at: at(1), turn: 't', activity: 'Reading' },
  { type: 'turn.text', at: at(2), turn: 't', text: 'Found ', mode: 'append' },
  { type: 'turn.text', at: at(3), turn: 't', text: 'it.', mode: 'append' },
  { type: 'step.started', at: at(3), turn: 't', step: { id: 's', kind: 'read', label: 'Read total.ts' } },
  { type: 'step.ended', at: at(4), step: 's', state: 'ok' },
  { type: 'step.started', at: at(4), turn: 't', step: { id: 's2', kind: 'command', label: 'Ran tests' } },
  { type: 'turn.ended', at: at(5), turn: 't', state: 'stopped' },
  { type: 'run.activity', at: at(5), run: 'r', activity: 'Waiting' },
  { type: 'run.state', at: at(6), run: 'r', state: 'done' },
];

describe('reduce', () => {
  it('folds a run, its turn and its steps', () => {
    const model = replay(events);
    expect(model.runs).toEqual([
      { id: 'r', title: 'Fix the total', state: 'done', started: at(0), ended: at(6) },
    ]);
    const [turn] = model.turns;
    expect(turn).toMatchObject({ text: 'Found it.', state: 'stopped', ended: at(5) });
    expect(turn).not.toHaveProperty('activity');
    expect(turn?.steps.map((step) => [step.id, step.state, step.ended])).toEqual([
      ['s', 'ok', at(4)],
      ['s2', 'failed', at(5)],
    ]);
  });

  it('gives the model at a moment, the moment included', () => {
    const model = replay({ version: 1, source: { kind: 'hand' }, events }, at(2));
    expect(model.turns[0]).toMatchObject({ text: 'Found ', state: 'streaming', activity: 'Reading' });
    expect(replay(events, Date.parse(at(0))).turns).toEqual([]);
  });

  it('ignores an event for an id it doesn’t know, and a repeated start', () => {
    const model = replay(events);
    expect(reduce(model, { type: 'turn.text', at: at(9), turn: 'nobody', text: 'x', mode: 'append' })).toBe(
      model,
    );
    expect(reduce(model, { type: 'step.ended', at: at(9), step: 'nobody', state: 'ok' })).toBe(model);
    expect(reduce(model, events[0]!)).toBe(model);
  });

  it('replaces text, opens and closes an ask, and sets a document', () => {
    let model = reduce(emptyModel(), events[0]!);
    model = reduce(model, events[1]!);
    model = reduce(model, { type: 'turn.text', at: at(2), turn: 't', text: 'All of it', mode: 'replace' });
    model = reduce(model, {
      type: 'ask.opened',
      at: at(3),
      ask: {
        id: 'a',
        run: 'r',
        from: 'Claude',
        says: 'Push now?',
        choices: [{ id: 'y', label: 'Yes' }],
        waiting: 'blocked',
      },
    });
    model = reduce(model, {
      type: 'ask.closed',
      at: at(4),
      ask: 'a',
      state: 'answered',
      answer: { choice: 'y', by: 'You' },
    });
    const doc = { id: 'd', title: 'Notes', sections: [] };
    model = reduce(model, { type: 'doc.set', at: at(5), doc });
    model = reduce(model, { type: 'doc.set', at: at(6), doc: { ...doc, title: 'Release notes' } });
    expect(model.turns[0]?.text).toBe('All of it');
    expect(model.asks[0]).toMatchObject({
      state: 'answered',
      asked: at(3),
      answer: { choice: 'y', by: 'You', at: at(4) },
    });
    expect(model.docs).toEqual([{ id: 'd', title: 'Release notes', sections: [] }]);
  });

  it('replays events out of order without dropping the earlier ones', () => {
    const shuffled = [events[0]!, events[10]!, ...events.slice(1, 10)];
    expect(replay(shuffled, at(5)).runs).toHaveLength(1);
    expect(replay(shuffled, at(5)).turns[0]?.text).toBe('Found it.');
  });

  it('reopens a closed ask when it opens again, and leaves an open one alone', () => {
    const ask = {
      id: 'a',
      run: 'r',
      from: 'Claude',
      says: 'Push now?',
      choices: [],
      waiting: 'blocked' as const,
    };
    let model = reduce(emptyModel(), { type: 'ask.opened', at: at(1), ask });
    model = reduce(model, {
      type: 'ask.closed',
      at: at(2),
      ask: 'a',
      state: 'answered',
      answer: { text: 'Yes', by: 'Robin' },
    });
    model = reduce(model, { type: 'ask.opened', at: at(3), ask });
    expect(model.asks).toEqual([{ ...ask, state: 'open', asked: at(3) }]);
    expect(reduce(model, { type: 'ask.opened', at: at(4), ask: { ...ask, says: 'Other' } })).toBe(model);
  });

  it('reopens a run that works again, and drops its end', () => {
    const model = reduce(replay(events), { type: 'run.state', at: at(8), run: 'r', state: 'working' });
    expect(model.runs[0]).not.toHaveProperty('ended');
  });
});

describe('combine and span', () => {
  it('merges recordings in time order, the earlier recording first on a tie', () => {
    const other: RunEvent[] = [{ type: 'run.started', at: at(0), run: { id: 'o', title: 'Other' } }];
    expect(
      combine({ version: 1, source: { kind: 'hand' }, events }, other)
        .events.slice(0, 2)
        .map((event) => event.type === 'run.started' && event.run.id),
    ).toEqual(['r', 'o']);
    expect(span(events)).toEqual({ from: Date.parse(at(0)), to: Date.parse(at(6)) });
    expect(span([])).toBeNull();
  });
});

describe('what a run was told', () => {
  const told = {
    role: { id: 'developer', version: 3, hash: 'a'.repeat(64) },
    rendering: 'b'.repeat(64),
    target: 'claude-code',
  };
  const recordingOf = (run: object): RunRecord => ({
    version: 1,
    source: { kind: 'hand' },
    events: [{ type: 'run.started', at: at(0), run: { id: 'r', title: 'Fix it', ...run } } as RunEvent],
  });

  it('keeps the role, the rendering and the target a run started from', () => {
    expect(replay(recordingOf({ told })).runs[0]?.told).toEqual(told);
    expect(validRecord(recordingOf({ told })), errorsOf(validRecord)).toBe(true);
    const stepped = { ...told, role: { ...told.role, id: 'step-2' } };
    expect(validRecord(recordingOf({ told: stepped })), errorsOf(validRecord)).toBe(true);
  });

  it('refuses a told link with a short hash, a capital, a version 0 or an engine that is not one lowercase word', () => {
    for (const wrong of [
      { ...told, rendering: 'b'.repeat(63) },
      { ...told, role: { ...told.role, hash: 'A'.repeat(64) } },
      { ...told, role: { ...told.role, version: 0 } },
      { ...told, role: { ...told.role, id: 'Developer' } },
      { ...told, role: { ...told.role, id: '2-step' } },
      { ...told, target: 'Claude Code' },
    ])
      expect(validRecord(recordingOf({ told: wrong }))).toBe(false);
  });

  it('keeps text by response in response order, and reads a call without a response as the last', () => {
    const turn = replay([
      { type: 'run.started', at: at(0), run: { id: 'r', title: 'Answer' } },
      {
        type: 'turn.started',
        at: at(0),
        turn: { id: 't', run: 'r', speaker: { kind: 'agent', name: 'Claude' } },
      },
      { type: 'turn.text', at: at(1), turn: 't', text: 'second', mode: 'append', response: 2 },
      { type: 'turn.text', at: at(1), turn: 't', text: 'first', mode: 'append', response: 1 },
      { type: 'turn.usage', at: at(2), turn: 't', finish: 'end_turn', usage: { output: 1 } },
      { type: 'turn.usage', at: at(3), turn: 't', response: 2, finish: 'tool_use', usage: { output: 2 } },
    ]).turns[0]!;
    expect(turn.said).toEqual([
      { response: 1, text: 'first' },
      { response: 2, text: 'second' },
    ]);
    expect(turn).toMatchObject({ finish: 'end_turn', usage: { output: 3 } });
  });

  it('keeps the latest report of each usage window, and each fresh start once', () => {
    const run = replay([
      { type: 'run.started', at: at(0), run: { id: 'r', title: 'Work', project: 'shop', kind: 'fix' } },
      {
        type: 'limit.reported',
        at: at(1),
        run: 'r',
        window: 'five_hour',
        utilization: 0.5,
        status: 'allowed',
      },
      { type: 'limit.reported', at: at(2), run: 'r', window: 'seven_day', utilization: 0.2 },
      {
        type: 'limit.reported',
        at: at(3),
        run: 'r',
        window: 'five_hour',
        utilization: 0.9,
        status: 'warning',
      },
      { type: 'session.started', at: at(4), run: 'r', session: 's2', notes: 'Begin from the plan.' },
      { type: 'session.started', at: at(5), run: 'r', session: 's2' },
      { type: 'limit.reported', at: at(6), run: 'nobody', window: 'five_hour' },
    ]).runs[0]!;
    expect(run).toMatchObject({ project: 'shop', kind: 'fix' });
    expect(run.limits).toEqual([
      { window: 'five_hour', at: at(3), utilization: 0.9, status: 'warning' },
      { window: 'seven_day', at: at(2), utilization: 0.2 },
    ]);
    expect(run.sessions).toEqual([{ session: 's2', at: at(4), notes: 'Begin from the plan.' }]);
  });

  it('sets an open ask aside and back, relays and reminds it, and closes it with a reason', () => {
    const robin = { kind: 'person' as const, name: 'Robin' };
    const sam = { kind: 'teammate' as const, name: 'Sam' };
    const opened: RunEvent[] = [
      { type: 'run.started', at: at(0), run: { id: 'r', title: 'Work' } },
      {
        type: 'ask.opened',
        at: at(1),
        ask: {
          id: 'a',
          run: 'r',
          from: 'Claude',
          says: 'Try the preview?',
          choices: [],
          waiting: 'blocked',
          for: robin,
          consequence: 'The merge waits on the try.',
          goesAhead: at(30),
        },
      },
      { type: 'ask.deferred', at: at(2), ask: 'a', until: at(20) },
    ];
    expect(replay(opened).asks[0]).toMatchObject({
      deferred: { at: at(2), until: at(20) },
      goesAhead: at(30),
    });
    const handled = replay([
      ...opened,
      { type: 'ask.resumed', at: at(3), ask: 'a' },
      { type: 'ask.relayed', at: at(4), ask: 'a', to: sam, by: robin },
      { type: 'ask.reminded', at: at(5), ask: 'a', to: sam },
    ]).asks[0]!;
    expect(handled).not.toHaveProperty('deferred');
    expect(handled).toMatchObject({
      for: sam,
      relays: [{ at: at(4), to: sam, by: robin }],
      reminders: [{ at: at(5), to: sam }],
    });
    const closed = replay([
      ...opened,
      { type: 'ask.closed', at: at(6), ask: 'a', state: 'withdrawn', reason: 'merged-untried' },
      { type: 'ask.relayed', at: at(7), ask: 'a', to: sam },
      { type: 'ask.deferred', at: at(8), ask: 'a' },
    ]).asks[0]!;
    expect(closed).toMatchObject({ state: 'withdrawn', reason: 'merged-untried', for: robin });
    expect(closed).not.toHaveProperty('deferred');
    expect(closed).not.toHaveProperty('relays');
    const again = replay([
      ...opened,
      { type: 'ask.closed', at: at(6), ask: 'a', state: 'withdrawn', reason: 'merged-untried' },
      { ...opened[1]!, at: at(7) } as RunEvent,
      {
        type: 'ask.closed',
        at: at(8),
        ask: 'a',
        state: 'answered',
        answer: { choice: 'allow', by: 'Robin' },
      },
    ]).asks[0]!;
    expect(again).toMatchObject({ state: 'answered', answer: { choice: 'allow' } });
    expect(again).not.toHaveProperty('reason');
  });

  it('starts the lists of a run and an ask afresh when the record gives them in another shape', () => {
    const sam = { kind: 'teammate' as const, name: 'Sam' };
    const model = replay([
      {
        type: 'run.started',
        at: at(0),
        run: { id: 'r', title: 'Work', limits: 'none', sessions: {} },
      } as unknown as RunEvent,
      {
        type: 'ask.opened',
        at: at(1),
        ask: { id: 'a', run: 'r', from: 'Claude', says: 'Go?', choices: [], waiting: 'blocked', relays: 2 },
      } as unknown as RunEvent,
      { type: 'limit.reported', at: at(2), run: 'r', window: 'five_hour' },
      { type: 'session.started', at: at(3), run: 'r', session: 's2' },
      { type: 'ask.relayed', at: at(4), ask: 'a', to: sam },
      { type: 'ask.reminded', at: at(5), ask: 'a' },
    ]);
    expect(model.runs[0]).toMatchObject({
      limits: [{ window: 'five_hour', at: at(2) }],
      sessions: [{ session: 's2', at: at(3) }],
    });
    expect(model.asks[0]).toMatchObject({ relays: [{ at: at(4), to: sam }], reminders: [{ at: at(5) }] });
  });

  it('keeps who answered, an agent standing in for a person, beside the name it answered by', () => {
    const lead = { kind: 'agent' as const, name: 'Lead', onBehalfOf: 'Robin' };
    const record: RunRecord = {
      version: 1,
      source: { kind: 'hand' },
      events: [
        { type: 'run.started', at: at(0), run: { id: 'r', title: 'Work' } },
        {
          type: 'ask.opened',
          at: at(1),
          ask: { id: 'a', run: 'r', from: 'Claude', says: 'Go?', choices: [], waiting: 'blocked' },
        },
        {
          type: 'ask.closed',
          at: at(2),
          ask: 'a',
          state: 'answered',
          answer: { text: 'Go', by: 'Lead', speaker: lead },
        },
      ],
    };
    expect(validRecord(record), errorsOf(validRecord)).toBe(true);
    expect(replay(record).asks[0]?.answer).toEqual({ text: 'Go', by: 'Lead', speaker: lead, at: at(2) });
  });
});
