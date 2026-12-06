import { describe, expect, it } from 'vitest';
import { twin } from '../../test/records/twins.ts';
import type { RunEvent, RunRecord } from '../record/events.ts';
import { canonical, canonicalText, CANONICAL_VERSION } from './canonical.ts';
import { host } from '../../test/records/host.ts';

const base = twin({ folder: '/srv/a/shop', ids: 'a', minute: 1, thoughts: 1, firstDone: 'read' });
const other = twin({ folder: '/tmp/work/shop', ids: 'b', minute: 7, thoughts: 2, firstDone: 'test' });

describe('canonical', () => {
  it('gives equal runs the same form, wherever they ran, however their results arrived and however much they thought', () => {
    expect(canonicalText(canonical(other))).toBe(canonicalText(canonical(base)));
  });

  it('keeps a refusal as a difference', () => {
    const refused = twin({
      folder: '/tmp/work/shop',
      ids: 'c',
      minute: 3,
      thoughts: 0,
      firstDone: 'read',
      refused: true,
    });
    expect(canonicalText(canonical(refused))).not.toBe(canonicalText(canonical(base)));
    const turn = (canonical(refused).runs[0] as { turns: { finish?: string; reason?: string }[] }).turns[1];
    expect(turn).toMatchObject({ finish: 'refusal', reason: 'refusal' });
  });

  it('names turns and steps by structure, and rewrites the working folder at path boundaries only', () => {
    const form = canonical(base);
    const run = form.runs[0] as {
      id: string;
      turns: { id: string; steps: { id: string; tool?: { input?: unknown }; detail?: string }[] }[];
    };
    expect(run.id).toBe('r1');
    expect(run.turns.map((turn) => turn.id)).toEqual(['r1/t1', 'r1/t2']);
    expect(run.turns[1]!.steps.map((step) => step.id)).toEqual(['r1/t2/s1.1', 'r1/t2/s1.2']);
    expect(run.turns[1]!.steps[1]!.tool?.input).toEqual({ command: 'cd . && npm test' });
    const next: RunRecord = {
      ...base,
      events: base.events.map((event) =>
        event.type === 'step.ended' && event.detail
          ? { ...event, detail: `${event.detail} /srv/a/shop2/x` }
          : event,
      ),
    };
    expect(canonicalText(canonical(next))).toContain('/srv/a/shop2/x');
  });

  it('names a run by the step that started it, and siblings in a place by their content', () => {
    const at = '2026-01-15T12:00:00Z';
    const forked = (order: string[]): RunRecord => ({
      version: 1,
      source: { kind: 'hand' },
      events: [
        { type: 'run.started', at, run: { id: 'lead', title: 'Compare' } },
        {
          type: 'turn.started',
          at,
          turn: { id: 't', run: 'lead', speaker: { kind: 'agent', name: 'Lead' } },
        },
        {
          type: 'step.started',
          at,
          turn: 't',
          step: { id: 'call', kind: 'tool', label: 'Task', slot: { response: 1, call: 1 } },
        },
        ...order.map((title): RunEvent => ({
          type: 'run.started',
          at,
          run: { id: `child-${title}`, title, parent: 'lead', fork: { reason: title, step: 'call' } },
        })),
      ],
    });
    const first = canonical(forked(['Read the card flow', 'Read the invoice flow']));
    expect(canonicalText(canonical(forked(['Read the invoice flow', 'Read the card flow'])))).toBe(
      canonicalText(first),
    );
    expect((first.runs as { id: string; title?: string }[]).map((run) => [run.id, run.title])).toEqual([
      ['r1', undefined],
      ['r1/t1/s1.1/r1', 'Read the card flow'],
      ['r1/t1/s1.1/r2', 'Read the invoice flow'],
    ]);
  });

  it('reads a parent that starts later as no parent, lets a run own its folder, and leaves out ids it never named', () => {
    const at = '2026-01-15T12:00:00Z';
    const form = canonical({
      version: 1,
      source: { kind: 'hand' },
      events: [
        { type: 'run.started', at, run: { id: 'a', title: 'Lead', parent: 'b', cwd: '/srv/a/shop' } },
        {
          type: 'run.started',
          at,
          run: {
            id: 'b',
            title: 'Helper',
            parent: 'a',
            cwd: '/srv/a/shop',
            join: { into: 'gone', quorum: 'all' },
          },
        },
        { type: 'turn.started', at, turn: { id: 't', run: 'b', speaker: { kind: 'agent', name: 'Helper' } } },
        { type: 'turn.text', at, turn: 't', text: 'Read /srv/a/shop/a.ts', mode: 'replace' },
      ],
    });
    expect(form.runs).toEqual([
      { id: 'r1', state: 'working', turns: [], asks: [], docs: [] },
      {
        id: 'r1/r1',
        parent: 'r1',
        title: 'Helper',
        state: 'working',
        turns: [
          {
            id: 'r1/r1/t1',
            speaker: { kind: 'agent', name: 'Helper' },
            text: 'Read ./a.ts',
            state: 'streaming',
            steps: [],
          },
        ],
        asks: [],
        docs: [],
      },
    ]);
  });

  it('orders asks and documents by structure and content, and sets a root run’s title aside', () => {
    const at = '2026-01-15T12:00:00Z';
    const ask = (id: string, step: string): RunEvent => ({
      type: 'ask.opened',
      at,
      ask: {
        id,
        run: 'lead',
        step,
        from: 'Claude',
        says: `May I run ${step}?`,
        choices: [],
        waiting: 'blocked',
      },
    });
    const doc = (id: string, title: string): RunEvent => ({
      type: 'doc.set',
      at,
      doc: { id, run: 'lead', title, sections: [] },
    });
    const made = (title: string, order: 'one' | 'other'): RunRecord => {
      const asks = [ask(`${order}-a`, 'first'), ask(`${order}-b`, 'second')];
      const docs = [
        doc('/srv/a/shop/b.md', 'B'),
        doc('/srv/a/shop/a.md', 'A'),
        doc(`${order}-plan`, 'Plan'),
        doc(`${order}-notes`, 'Notes'),
      ];
      return {
        version: 1,
        source: { kind: 'hand' },
        events: [
          { type: 'run.started', at, run: { id: 'lead', title, cwd: '/srv/a/shop' } },
          {
            type: 'turn.started',
            at,
            turn: { id: 't', run: 'lead', speaker: { kind: 'agent', name: 'Claude' } },
          },
          ...['first', 'second'].map((id, call): RunEvent => ({
            type: 'step.started',
            at,
            turn: 't',
            step: { id, kind: 'command', label: id, slot: { response: 1, call: call + 1 } },
          })),
          ...(order === 'one' ? asks : asks.toReversed()),
          ...(order === 'one' ? docs : docs.toReversed()),
        ],
      };
    };
    const form = canonical(made('Fix the basket', 'one'));
    expect(canonicalText(canonical(made('Basket total, take two', 'other')))).toBe(canonicalText(form));
    const run = form.runs[0] as {
      title?: string;
      asks: { id: string }[];
      docs: { id: string; title: string }[];
    };
    expect(run.title).toBeUndefined();
    expect(run.asks.map((each) => each.id)).toEqual(['r1/t1/s1.1/a1', 'r1/t1/s1.2/a1']);
    expect(run.docs.map((each) => [each.id, each.title])).toEqual([
      ['./a.md', 'A'],
      ['./b.md', 'B'],
      ['r1/d1', 'Notes'],
      ['r1/d2', 'Plan'],
    ]);
  });

  it('breaks a tie between sibling runs by everything else they hold', () => {
    const at = '2026-01-15T12:00:00Z';
    const child = (id: string, command: string): RunEvent[] => [
      { type: 'run.started', at, run: { id, title: 'Check', parent: 'lead', cwd: '/srv/a/shop' } },
      {
        type: 'turn.started',
        at,
        turn: { id: `${id}-t`, run: id, speaker: { kind: 'agent', name: 'Helper' } },
      },
      {
        type: 'step.started',
        at,
        turn: `${id}-t`,
        step: {
          id: `${id}-s`,
          kind: 'command',
          label: 'Ran',
          tool: { name: 'Bash', call: id, input: { command } },
        },
      },
      { type: 'step.ended', at, step: `${id}-s`, state: command.includes('lint') ? 'failed' : 'ok' },
    ];
    const made = (first: string, second: string): RunRecord => ({
      version: 1,
      source: { kind: 'hand' },
      events: [
        { type: 'run.started', at, run: { id: 'lead', title: 'Check the shop', cwd: '/srv/a/shop' } },
        ...child(first, first === 'x' ? 'npm test' : 'npm run lint'),
        ...child(second, second === 'x' ? 'npm test' : 'npm run lint'),
      ],
    });
    expect(canonicalText(canonical(made('y', 'x')))).toBe(canonicalText(canonical(made('x', 'y'))));
  });

  it('rewrites a folder wherever a path can start and end, and not inside a longer name', () => {
    const at = '2026-01-15T12:00:00Z';
    const detail = [
      'file:///srv/a/shop/x',
      'PATH=/bin:/srv/a/shop/bin',
      '>/srv/a/shop/out.log',
      '<dir>/srv/a/shop/y',
      'Saved in /srv/a/shop.',
      'Kept /srv/a/shop.git and /mnt/srv/a/shop/z',
    ].join('\n');
    const form = canonical({
      version: 1,
      source: { kind: 'hand' },
      events: [
        { type: 'run.started', at, run: { id: 'r', title: 'Build', cwd: '/srv/a/shop' } },
        { type: 'turn.started', at, turn: { id: 't', run: 'r', speaker: { kind: 'agent', name: 'Claude' } } },
        { type: 'step.started', at, turn: 't', step: { id: 's', kind: 'command', label: 'Ran' } },
        { type: 'step.ended', at, step: 's', state: 'ok', detail },
      ],
    });
    const step = (form.runs[0] as { turns: { steps: { detail: string }[] }[] }).turns[0]!.steps[0]!;
    expect(step.detail.split('\n')).toEqual([
      'file://./x',
      'PATH=/bin:./bin',
      '>./out.log',
      '<dir>./y',
      'Saved in ..',
      'Kept /srv/a/shop.git and /mnt/srv/a/shop/z',
    ]);
  });

  it('keeps who an ask is for, what waiting costs, why it closed and who answered, at version 2', () => {
    const form = canonical(host);
    expect(form.version).toBe(CANONICAL_VERSION);
    expect(CANONICAL_VERSION).toBe(2);
    const run = form.runs[0] as Record<string, unknown> & {
      asks: Record<string, unknown>[];
      docs: { sections: Record<string, unknown>[] }[];
    };
    expect(run.asks[0]).toMatchObject({
      for: { kind: 'teammate', name: 'Sam' },
      consequence: 'The fix waits until the tests have run.',
      answer: { by: 'Lead', speaker: { kind: 'agent', name: 'Lead', onBehalfOf: 'Robin' } },
    });
    expect(run.asks[1]).toMatchObject({ state: 'withdrawn', reason: 'merged-untried' });
    for (const set of ['goesAhead', 'deferred', 'relays', 'reminders'])
      expect(run.asks[0], set).not.toHaveProperty(set);
    for (const set of ['name', 'kind', 'project', 'origin', 'limits', 'sessions'])
      expect(run, set).not.toHaveProperty(set);
    const doc = run.docs[0]!;
    expect(doc.sections[0]).toMatchObject({ changedBy: { kind: 'person', name: 'Robin' } });
    expect(run.told).toMatchObject({ role: { id: 'fixer' }, target: 'agent-sdk', turn: 'from-notes' });
  });

  it('leaves a record without the new fields as it was, but for the version', () => {
    const form = JSON.parse(canonicalText(canonical(base))) as Record<string, unknown>;
    expect(form.version).toBe(2);
    expect(canonicalText(canonical(base))).not.toMatch(/onBehalfOf|changedBy|consequence|"for"/);
  });
});
