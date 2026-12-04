import { describe, expect, it } from 'vitest';
import { twin } from '../../test/records/twins.ts';
import type { RunEvent, RunRecord } from '../record/events.ts';
import { canonical, canonicalText } from './canonical.ts';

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
    expect((first.runs as { id: string; title: string }[]).map((run) => [run.id, run.title])).toEqual([
      ['r1', 'Compare'],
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
      { id: 'r1', title: 'Lead', state: 'working', turns: [], asks: [], docs: [] },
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
});
