import { describe, expect, it } from 'vitest';
import { check } from '../cli/check.ts';
import { replay } from '../record/reduce.ts';
import { host } from '../../test/records/host.ts';
import { at, init, recorded, said, session } from '../../test/records/agent-sdk.ts';
import { agentSdkReader } from './agent-sdk.ts';

describe('what a host writes through the Agent SDK reader', () => {
  it('writes a record that version 1 knows field by field', () => {
    expect(check(host, { strict: true })).toEqual({ ok: true, problems: [] });
  });

  it('checks the times the additions hold, as it checks each event’s own', () => {
    const odd = (place: number, change: (event: Record<string, unknown>) => object) => ({
      ...host,
      events: host.events.map((event, each) =>
        each === place ? change(event as unknown as Record<string, unknown>) : event,
      ),
    });
    const index = (type: string) => host.events.findIndex((event) => event.type === type);
    const opened = index('ask.opened');
    const paths = (record: object) => check(record).problems.map((problem) => problem.path);
    expect(
      paths(odd(opened, (event) => ({ ...event, ask: { ...(event.ask as object), goesAhead: 'noon' } }))),
    ).toEqual([`/events/${opened}/ask/goesAhead`]);
    expect(
      paths(odd(index('ask.deferred'), (event) => ({ ...event, until: '2026-13-01T09:00:00Z' }))),
    ).toEqual([`/events/${index('ask.deferred')}/until`]);
    expect(paths(odd(index('limit.reported'), (event) => ({ ...event, resets: 'soon' })))).toEqual([
      `/events/${index('limit.reported')}/resets`,
    ]);
  });

  it('starts the run with its short name, kind, project and the record it was started from', () => {
    expect(replay(host).runs[0]).toMatchObject({
      title: 'Fix the basket total',
      name: 'Basket total',
      kind: 'fix',
      project: 'shop',
      origin: { run: 'p1', session: 'p1', turn: 'p1:4' },
      told: { role: { id: 'fixer', version: 3 }, target: 'agent-sdk', turn: 'from-notes' },
    });
    const record = recorded((reader) => [reader.read(init, at(0))]);
    expect(record.events[0]).toMatchObject({ run: { id: 's1' } });
    expect(record.events[0]).not.toHaveProperty('run.project');
    const spoken = agentSdkReader({ kind: 'Set up' });
    expect(spoken.read(init, at(0))[0]).toMatchObject({ run: { kind: 'set-up' } });
  });

  it('reads each rate limit event as the latest report of its window', () => {
    const run = replay(host).runs[0]!;
    expect(run.limits).toEqual([
      {
        window: 'five_hour',
        at: '2026-03-02T09:01:00.000Z',
        utilization: 0.82,
        resets: '2026-03-02T13:00:00.000Z',
        status: 'warning',
        threshold: 0.75,
      },
      {
        window: 'seven_day',
        at: '2026-03-02T09:19:00.000Z',
        utilization: 0.4,
        resets: '2026-03-07T12:00:00.000Z',
        status: 'allowed',
      },
    ]);
    const reader = agentSdkReader();
    const limit = (info: object) =>
      reader.read({ ...session, type: 'rate_limit_event', rate_limit_info: info }, at(2));
    expect(limit({ status: 'rejected' })).toEqual([]);
    reader.read(init, at(1));
    expect(limit({ status: 'rejected', resetsAt: 1772456400000 })).toEqual([
      {
        type: 'limit.reported',
        at: at(2),
        run: 's1',
        window: 'unknown',
        resets: '2026-03-02T13:00:00.000Z',
        status: 'rejected',
      },
    ]);
    expect(limit({ status: 'Odd Word', rateLimitType: 'seven_day_opus', utilization: -1 })).toEqual([
      { type: 'limit.reported', at: at(2), run: 's1', window: 'seven_day_opus' },
    ]);
    expect(reader.read({ ...session, type: 'rate_limit_event' }, at(3))).toEqual([]);
    expect(limit({ status: 'constructor', rateLimitType: 'five_hour' })).toEqual([
      { type: 'limit.reported', at: at(2), run: 's1', window: 'five_hour', status: 'constructor' },
    ]);
  });

  it('keeps who an ask is for, what waiting costs and when it goes ahead, through its handling', () => {
    const asks = replay(host).asks;
    expect(asks[0]).toMatchObject({
      id: 'req-1',
      for: { kind: 'teammate', name: 'Sam' },
      consequence: 'The fix waits until the tests have run.',
      goesAhead: '2026-03-02T09:40:00.000Z',
      relays: [{ to: { kind: 'teammate', name: 'Sam' }, by: { kind: 'person', name: 'Robin' } }],
      reminders: [{ to: { kind: 'teammate', name: 'Sam' } }],
      answer: { choice: 'allow', by: 'Lead', speaker: { kind: 'agent', name: 'Lead', onBehalfOf: 'Robin' } },
    });
    expect(asks[0]).not.toHaveProperty('deferred');
    expect(asks[1]).toMatchObject({ id: 'try-1', state: 'withdrawn', reason: 'merged-untried' });
    const deferred = host.events.find((event) => event.type === 'ask.deferred');
    expect(deferred).toEqual({
      type: 'ask.deferred',
      at: '2026-03-02T09:04:00.000Z',
      ask: 'req-1',
      until: '2026-03-02T09:20:00.000Z',
    });
  });

  it('opens a waiting permission ask before the host handles it, and drops a time it cannot read', () => {
    const reader = agentSdkReader();
    reader.read(init, at(0));
    const request = { id: 'req-9', tool: 'Bash', toolUseID: 'call-late', input: { command: 'ls' } };
    expect(reader.asked(request, { at: at(1), goesAhead: 'tomorrow' })).toEqual([]);
    const types = (events: { type: string }[]) => events.map((event) => event.type);
    const set = reader.deferred('req-9', 'after lunch', at(2));
    expect(types(set)).toEqual(['ask.opened', 'ask.deferred']);
    expect(set[0]).not.toHaveProperty('ask.goesAhead');
    expect(set[1]).toEqual({ type: 'ask.deferred', at: at(2), ask: 'req-9' });
    expect(types(reader.resumed('req-9', at(3)))).toEqual(['ask.resumed']);
    const other = agentSdkReader();
    other.read(init, at(0));
    other.asked({ ...request, id: 'req-8' }, at(1));
    expect(types(other.withdrawn('req-8', 'merged-untried', at(2)))).toEqual(['ask.opened', 'ask.closed']);
  });

  it('records an answer’s speaker, a reason for closing it, and a cancel withdrawn with its reason', () => {
    const reader = agentSdkReader();
    reader.read(init, at(0));
    reader.asked({ kind: 'input', id: 'in-1', message: 'Your token?' }, at(1));
    const sam = { kind: 'teammate' as const, name: 'Sam' };
    expect(
      reader.answered('in-1', { action: 'accept' }, { speaker: sam, reason: 'Done Early', at: at(2) }),
    ).toEqual([
      {
        type: 'ask.closed',
        at: at(2),
        ask: 'in-1',
        state: 'answered',
        answer: { choice: 'accept', by: 'Sam', speaker: sam },
        reason: 'done-early',
      },
    ]);
    expect(reader.answered('in-2', { action: 'cancel' }, { reason: 'timed out', at: at(3) })).toEqual([
      { type: 'ask.closed', at: at(3), ask: 'in-2', state: 'withdrawn', reason: 'timed-out' },
    ]);
    expect(reader.withdrawn('in-3', undefined, at(4))).toEqual([
      { type: 'ask.closed', at: at(4), ask: 'in-3', state: 'withdrawn' },
    ]);
  });

  it('marks a fresh start when the stream begins a new session, with the notes it began from', () => {
    expect(host.source.session).toBe('h1');
    expect(replay(host).runs[0]?.sessions).toEqual([
      {
        session: 'h2',
        at: '2026-03-02T09:19:00.000Z',
        notes: 'The basket total rounds once. Next: the receipt.',
      },
    ]);
    const record = recorded((reader) => [
      reader.read(init, at(0)),
      reader.read({ ...init, session_id: 's2' }, at(1)),
      reader.fresh({ session: 's3', notes: 'From the plan.', at: at(2) }),
      reader.read({ ...init, session_id: 's3' }, at(3)),
      reader.fresh({ notes: 'From s3.', at: at(4) }),
      reader.read({ ...init, session_id: 's3' }, at(4)),
      reader.read({ ...init, session_id: 's4' }, at(5)),
      reader.read({ ...init, session_id: 's5' }, at(6)),
      reader.fresh({ session: 's1', at: at(7) }),
      reader.end(at(8)),
    ]);
    expect(replay(record).runs[0]?.sessions).toEqual([
      { session: 's3', at: at(2), notes: 'From the plan.' },
      { session: 's4', at: at(5), notes: 'From s3.' },
    ]);
    const early = recorded((reader) => [
      reader.fresh({ notes: 'Too early.', at: at(0) }),
      reader.read(init, at(0)),
      reader.read({ ...init, session_id: 's2' }, at(1)),
      reader.end(at(2)),
    ]);
    expect(replay(early).runs[0]).not.toHaveProperty('sessions');
    const resumed = agentSdkReader({ resume: record });
    expect(resumed.read({ ...init, session_id: 's3' }, at(9))).toEqual([]);
    expect(resumed.read(said('m9', [{ type: 'text', text: 'Back.' }]), at(10))).not.toContainEqual(
      expect.objectContaining({ type: 'session.started' }),
    );
    resumed.fresh({ notes: 'After the restart.', at: at(11) });
    expect(resumed.read({ ...init, session_id: 's6' }, at(12))).toContainEqual({
      type: 'session.started',
      at: at(12),
      run: 's1',
      session: 's6',
      notes: 'After the restart.',
    });
  });
});
