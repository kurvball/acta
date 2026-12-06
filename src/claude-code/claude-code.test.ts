import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readLines, subagentsBeside } from '../cli/record.ts';
import { errorsOf, validModel, validRecord } from '../../test/schema.ts';
import { claudeCodeReader } from './claude-code.ts';
import { fromClaudeCode } from './transcript.ts';
import { reduce, replay } from '../record/reduce.ts';
import { emptyModel } from '../record/model.ts';

const FIXTURES = ['plain', 'trouble', 'forked', 'asks', 'document'] as const;
const fixture = (name: string) => `test/fixtures/transcripts/${name}/session.jsonl`;
const recorded = (name: string, details = false, scrub = true) => {
  const file = fixture(name);
  return fromClaudeCode(readLines(readFileSync(file, 'utf8')).lines, {
    subagents: subagentsBeside(file),
    details,
    scrub,
  });
};

describe('fromClaudeCode on every fixture', () => {
  it.each(FIXTURES)('%s: a valid recording, valid at every event, and in time order', (name) => {
    const recording = recorded(name);
    expect(validRecord(recording), errorsOf(validRecord)).toBe(true);
    let model = emptyModel();
    for (const event of recording.events) {
      model = reduce(model, event);
      expect(validModel(model), errorsOf(validModel)).toBe(true);
    }
    const times = recording.events.map((event) => Date.parse(event.at));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(model.runs.every((run) => run.state === 'done')).toBe(true);
    expect(model.turns.every((turn) => turn.state !== 'streaming')).toBe(true);
  });
});

describe('what each fixture becomes', () => {
  it('plain: person and agent turns, thinking without its text, steps by kind, no results kept', () => {
    const model = replay(recorded('plain'));
    expect(model.runs[0]).toMatchObject({
      id: '5e55a0a1-plain',
      title: 'Fix the basket total',
      model: 'claude-opus-5-5',
    });
    expect(
      model.turns.map((turn) => [turn.speaker.kind, turn.steps.map((step) => `${step.kind}:${step.label}`)]),
    ).toEqual([
      ['person', []],
      [
        'agent',
        [
          'think:Thought for 4s',
          'read:Read apps/web/basket/total.ts',
          'search:Searched for “coupon.amount”',
          'command:Ran Run the basket tests',
        ],
      ],
      ['person', []],
      ['agent', ['edit:Edited apps/web/basket/total.ts', 'command:Ran pnpm test basket']],
    ]);
    expect(model.turns[1]?.text).toContain('\n\nA 10% coupon');
    expect(model.turns.flatMap((turn) => turn.steps).some((step) => step.detail !== undefined)).toBe(false);
    expect(model.turns.some((turn) => turn.text.includes('system-reminder'))).toBe(false);
  });

  it('keeps the first lines of each result with details', () => {
    const steps = replay(recorded('plain', true)).turns.flatMap((turn) => turn.steps);
    expect(steps.find((step) => step.kind === 'command')?.detail).toBe(
      '1 failed: a 10% coupon takes 10 off, not 10%',
    );
  });

  it('trouble: a refused step becomes an answered ask, a failed step fails, and an interruption stops the turn', () => {
    const model = replay(recorded('trouble'));
    const agent = model.turns[1]!;
    expect(agent.steps.map((step) => step.state)).toEqual(['refused', 'failed']);
    expect(agent.state).toBe('stopped');
    expect(model.asks).toEqual([
      expect.objectContaining({
        says: 'Allow this? Ran Remove the build folders',
        state: 'answered',
        answer: expect.objectContaining({ choice: 'deny' }),
      }),
    ]);
    expect(model.turns.map((turn) => turn.speaker.kind)).toEqual(['person', 'agent', 'person', 'agent']);
  });

  it('forked: two sub-agents grouped by message, joined with all and each, their turns in their own runs', () => {
    const model = replay(recorded('forked'));
    const [, card, invoice] = model.runs;
    expect(card).toMatchObject({
      title: 'Read the card checkout',
      parent: '9c4d22f3-forked',
      fork: { step: 'toolu_f1', group: '9c4d22f3-forked:msg_fork1' },
      join: { into: '9c4d22f3-forked', quorum: 'all' },
      state: 'done',
    });
    expect(invoice?.join?.quorum).toBe('each');
    expect(invoice?.fork?.group).toBe(card?.fork?.group);
    const inCard = model.turns.filter((turn) => turn.run === card?.id);
    expect(inCard.map((turn) => [turn.speaker, turn.steps.length])).toEqual([
      [{ kind: 'agent', name: 'Claude' }, 0],
      [{ kind: 'agent', name: 'Explorer' }, 2],
    ]);
    expect(model.turns[1]?.steps.map((step) => step.run)).toEqual([card?.id, invoice?.id]);
  });

  it('asks: questions with choices, one answered in words, and an approach approved and kept as a document', () => {
    const model = replay(recorded('asks'));
    expect(
      model.asks.map((ask) => [ask.says, ask.other ?? false, ask.answer?.choice ?? ask.answer?.text]),
    ).toEqual([
      ['Where should the gift message go?', true, '1'],
      ['How long may a message be?', true, 'Up to 200 characters'],
      ['Approve this approach?', false, 'approve'],
    ]);
    expect(model.docs[0]).toMatchObject({ title: 'Gift messages', kind: 'Approach' });
  });

  it('document: a Markdown file written then edited, its changed section kept with its text before', () => {
    expect(replay(recorded('document', false, false)).docs[0]?.id).toBe(
      '/home/robin/shop/docs/release-2.4.md',
    );
    const [doc] = replay(recorded('document')).docs;
    expect(doc).toMatchObject({
      id: '~/shop/docs/release-2.4.md',
      title: 'Release 2.4',
      kind: 'Document',
    });
    expect(doc?.sections.map((section) => [section.heading, section.state, section.before])).toEqual([
      ["What's new", 'changed', 'Gift messages at checkout.'],
      ['Fixed', 'ready', undefined],
    ]);
    expect(doc?.sections.map((section) => section.changedBy)).toEqual([
      { kind: 'agent', name: 'Claude' },
      undefined,
    ]);
  });
});

describe('lines that share a turn', () => {
  it('keeps every thinking block as its own step, one block per line as Claude Code writes them', () => {
    const line = (uuid: string, content: unknown[]) => ({
      type: 'assistant',
      uuid,
      timestamp: '2026-01-15T12:00:00Z',
      message: { id: 'm', content },
    });
    const thought = { type: 'thinking', thinking: 'left out', signature: 's' };
    const recording = fromClaudeCode([
      { type: 'user', uuid: 'u', timestamp: '2026-01-15T12:00:00Z', message: { content: 'Go.' } },
      line('a', [thought]),
      line('b', [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.ts' } }]),
      line('c', [thought]),
      { type: 'ai-title', aiTitle: 'Read a file' },
    ]);
    const [, agent] = replay(recording).turns;
    expect(agent?.steps.map((step) => step.kind)).toEqual(['think', 'read', 'think']);
    expect(recording.title).toBe('Read a file');
  });
});

const t = (second: number) => `2026-01-15T12:00:${String(second).padStart(2, '0')}.000Z`;
const user = (second: number, content: unknown, more: object = {}) => ({
  type: 'user',
  timestamp: t(second),
  uuid: `u${second}`,
  message: { content },
  ...more,
});
const said = (second: number, content: unknown[]) => ({
  type: 'assistant',
  timestamp: t(second),
  uuid: `a${second}`,
  message: { id: `m${second}`, content },
});
const call = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input });
const result = (second: number, id: string, more: object = {}, extra: object = {}) =>
  user(second, [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...more }], extra);

describe('sub-agents, asks and the end of a run', () => {
  it('ends a background sub-agent when its own transcript ends, not when it was launched', () => {
    const recording = fromClaudeCode(
      [
        user(0, 'Go.'),
        said(1, [call('bg', 'Agent', { description: 'Look around', run_in_background: true })]),
        result(2, 'bg', {}, { toolUseResult: { agentId: 'z' } }),
        said(40, [{ type: 'text', text: 'Done.' }]),
      ],
      { subagents: { z: [user(3, 'Look around.'), said(30, [{ type: 'text', text: 'Seen.' }])] } },
    );
    const child = replay(recording).runs.find((run) => run.id.endsWith('/bg'));
    expect(child).toMatchObject({ state: 'done', ended: t(30) });
  });

  it('stops a sub-agent whose result never came, and withdraws an ask still open, at the end', () => {
    const model = replay(
      fromClaudeCode([
        user(0, 'Go.'),
        said(1, [
          call('k', 'Agent', { description: 'Look' }),
          call('q', 'AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] }),
        ]),
      ]),
    );
    expect(model.runs.map((run) => run.state)).toEqual(['done', 'stopped']);
    expect(model.asks.map((ask) => ask.state)).toEqual(['withdrawn']);
  });

  it('starts the run again on a message after a result, as a multi-turn SDK session does', () => {
    const reader = claudeCodeReader({ run: 'sdk' });
    const events = [
      ...reader.read({ type: 'user', message: { content: 'One.' } }, t(0)),
      ...reader.read({ type: 'result', is_error: false }, t(1)),
      ...reader.read({ type: 'user', message: { content: 'Two.' } }, t(2)),
      ...reader.read({ type: 'assistant', message: { content: [{ type: 'text', text: 'Yes.' }] } }, t(3)),
    ];
    const model = replay(events);
    expect(model.runs[0]?.state).toBe('working');
    expect(model.turns.map((turn) => turn.text)).toEqual(['One.', 'Two.', 'Yes.']);
  });

  it('keeps $ patterns literal in an edit, and marks a section changed on the first edit seen', () => {
    const before = '# Prices\n\n## Now\n\nIt costs 5.\n\n## Later\n\nSame.';
    const model = replay(
      fromClaudeCode([
        user(0, 'Change the price.'),
        said(1, [
          call('e', 'Edit', {
            file_path: '/w/prices.md',
            old_string: 'It costs 5.',
            new_string: "$& costs $$5 and $'",
          }),
        ]),
        result(2, 'e', {}, { toolUseResult: { originalFile: before } }),
      ]),
    );
    const [doc] = model.docs;
    expect(doc?.sections.map((section) => [section.heading, section.state])).toEqual([
      ['Now', 'changed'],
      ['Later', 'ready'],
    ]);
    expect(doc?.sections[0]?.blocks[0]).toEqual({ kind: 'text', text: "$& costs $$5 and $'" });
    expect(doc?.sections[0]?.before).toBe('It costs 5.');
  });

  it('stops a turn interrupted beside a tool result, and skips a compact summary', () => {
    const model = replay(
      fromClaudeCode([
        user(0, 'Go.'),
        said(1, [call('r', 'Read', { file_path: 'a.ts' })]),
        user(2, [
          { type: 'tool_result', tool_use_id: 'r', content: 'x' },
          { type: 'text', text: '[Request interrupted by user for tool use]' },
        ]),
        user(3, 'Summary of the earlier conversation.', { isCompactSummary: true }),
      ]),
    );
    expect(model.turns.map((turn) => [turn.speaker.kind, turn.state])).toEqual([
      ['person', 'done'],
      ['agent', 'stopped'],
    ]);
  });
});

describe('claudeCodeReader on a live stream', () => {
  it('reads SDK messages one at a time, with the time it is given, and sub-agents inline', () => {
    const reader = claudeCodeReader({ run: 'live' });
    const out = [
      ...reader.read({ type: 'system', subtype: 'init', session_id: 's', model: 'claude-opus-5-5' }, t(0)),
      ...reader.read({ type: 'user', message: { role: 'user', content: 'Look around.' } }, t(1)),
      ...reader.read(
        {
          type: 'assistant',
          message: {
            id: 'm1',
            content: [{ type: 'tool_use', id: 'x', name: 'Task', input: { description: 'Look' } }],
          },
        },
        t(2),
      ),
      ...reader.read(
        {
          type: 'assistant',
          parent_tool_use_id: 'x',
          message: { id: 'm2', content: [{ type: 'text', text: 'Seen.' }] },
        },
        t(3),
      ),
      ...reader.read(
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'Seen.' }] } },
        t(4),
      ),
      ...reader.read({ type: 'result', is_error: false }, t(5)),
    ];
    const model = replay(out);
    expect(model.runs.map((run) => [run.id, run.state, run.started])).toEqual([
      ['live', 'done', t(0)],
      ['live/x', 'done', t(2)],
    ]);
    expect(model.turns.find((turn) => turn.run === 'live/x')).toMatchObject({ text: 'Seen.', state: 'done' });
    expect(reader.read({ type: 'user', message: { content: 'after the end' } })[0]).toMatchObject({
      type: 'run.state',
      state: 'working',
    });
  });
});

describe('what Acta adds to the transcript reader', () => {
  it('names the source, its version and session, and scrubs by default', () => {
    const record = recorded('document');
    expect(record.source).toMatchObject({ kind: 'claude-code' });
    expect(JSON.stringify(record)).not.toContain('/home/robin');
    expect(JSON.stringify(recorded('document', false, false))).toContain('/home/robin');
  });

  it('calls a transcript the Agent SDK wrote agent-sdk', () => {
    const line = (extra: object) => ({
      type: 'user',
      sessionId: 'session-1',
      version: '2.1.0',
      timestamp: '2026-01-15T12:00:00Z',
      uuid: 'u1',
      message: { role: 'user', content: 'Hi' },
      ...extra,
    });
    expect(fromClaudeCode([line({ entrypoint: 'sdk-ts' })]).source).toEqual({
      kind: 'agent-sdk',
      version: '2.1.0',
      session: 'session-1',
    });
    expect(fromClaudeCode([line({ entrypoint: 'cli' })]).source.kind).toBe('claude-code');
    const reader = claudeCodeReader();
    expect(reader.source).toEqual({ kind: 'claude-code' });
    reader.read(line({ entrypoint: 'sdk-py' }));
    expect(reader.source).toEqual({ kind: 'agent-sdk', version: '2.1.0', session: 'session-1' });
  });
});
