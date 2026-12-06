import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tidy } from '../../test/records/agent-sdk.ts';
import { exchanges } from '../../test/records/messages.ts';
import { twin } from '../../test/records/twins.ts';
import { host } from '../../test/records/host.ts';
import { errorsOf, validRecord } from '../../test/schema.ts';
import { canonical, canonicalText } from '../canonical/canonical.ts';
import { fromMessages } from '../messages/messages.ts';
import type { RunEvent, RunRecord } from '../record/events.ts';
import { replay } from '../record/reduce.ts';
import { fromOtlp } from './import.ts';
import { toOtlp } from './export.ts';
import { read, type Otlp, type Span } from './otlp.ts';

const forked = JSON.parse(
  readFileSync(new URL('../../schema/v1/samples/record-forked.json', import.meta.url), 'utf8'),
) as RunRecord;
const records: Record<string, RunRecord> = {
  forked,
  twin: twin({ folder: '/srv/a/shop', ids: 'a', minute: 1, thoughts: 1, firstDone: 'read' }),
  'agent-sdk': tidy,
  messages: fromMessages(exchanges),
  host,
};

const spansOf = (otlp: Otlp): Span[] =>
  otlp.resourceSpans.flatMap((each) => each.scopeSpans.flatMap((scope) => scope.spans));

describe('the OpenTelemetry mapping', () => {
  it('exports with content and imports back to the same canonical form', () => {
    for (const [name, record] of Object.entries(records)) {
      const back = fromOtlp(toOtlp(record, { content: true }));
      expect(validRecord(back), `${name}: ${errorsOf(validRecord)}`).toBe(true);
      expect(canonicalText(canonical(back)), name).toBe(canonicalText(canonical(record)));
    }
  });

  it('leaves content out by default, and keeps the structure', () => {
    const otlp = toOtlp(tidy);
    const text = JSON.stringify(otlp);
    for (const said of [
      'Tidy the shop folder',
      'Keep the logs',
      'Which logs go?',
      'Read the notes',
      'rm -rf logs',
    ])
      expect(text).not.toContain(said);
    const back = replay(fromOtlp(otlp));
    const whole = replay(tidy);
    expect(back.runs.map((run) => [run.id, run.state])).toEqual(whole.runs.map((run) => [run.id, run.state]));
    expect(back.turns.flatMap((turn) => turn.steps.map((step) => [step.id, step.state]))).toEqual(
      whole.turns.flatMap((turn) => turn.steps.map((step) => [step.id, step.state])),
    );
  });

  it('writes the conventions’ spans: invoke_agent per run, chat per call, execute_tool per tool step', () => {
    const spans = spansOf(toOtlp(tidy, { content: true }));
    const named = (prefix: string) => spans.filter((span) => span.name.startsWith(prefix));
    expect(named('invoke_agent')).toHaveLength(2);
    expect(named('chat')).toHaveLength(replay(tidy).turns.flatMap((turn) => turn.calls ?? []).length);
    const task = named('execute_tool Task')[0]!;
    expect(read(task.attributes)).toMatchObject({
      'gen_ai.operation.name': 'execute_tool',
      'gen_ai.tool.name': 'Task',
      'gen_ai.tool.call.id': 'call-task',
      'gen_ai.transfer.mode': 'return_to_caller',
      'gen_ai.transfer.target.name': 'Check the notes',
    });
    const child = named('invoke_agent Check the notes')[0]!;
    expect(child.parentSpanId).toBe(task.spanId);
    const chat = read(named('chat')[0]!.attributes);
    expect(chat).toMatchObject({
      'gen_ai.operation.name': 'chat',
      'gen_ai.provider.name': 'anthropic',
      'gen_ai.conversation.id': 's1',
    });
    const refused = named('execute_tool Bash').find(
      (span) => read(span.attributes)['gen_ai.tool.call.id'] === 'call-curl',
    )!;
    expect(refused.status).toEqual({ code: 2, message: 'rule' });
    expect(read(refused.attributes)['error.type']).toBe('rule');
  });

  it('puts a role’s prompt name and version on its runs’ chat spans, the version as a string', () => {
    const told = {
      role: { id: 'reviewer', version: 3, hash: 'a'.repeat(64) },
      rendering: 'b'.repeat(64),
      target: 'claude',
    };
    const record: RunRecord = {
      ...records.twin!,
      events: records.twin!.events.map((event) =>
        event.type === 'run.started' ? { ...event, run: { ...event.run, told } } : event,
      ),
    };
    const otlp = toOtlp(record);
    const chat = read(spansOf(otlp).find((span) => span.name.startsWith('chat'))!.attributes);
    expect(chat).toMatchObject({ 'gen_ai.prompt.name': 'reviewer', 'gen_ai.prompt.version': '3' });
    expect(replay(fromOtlp(otlp)).runs[0]?.told).toEqual(told);
    const later = { ...told, turn: 'corrected' };
    const turned = toOtlp({
      ...record,
      events: record.events.map((event) =>
        event.type === 'run.started' ? { ...event, run: { ...event.run, told: later } } : event,
      ),
    });
    const span = spansOf(turned).find((each) => read(each.attributes)['acta.told.turn'] !== undefined);
    expect(read(span!.attributes)).toMatchObject({
      'acta.told.role.id': 'reviewer',
      'acta.told.turn': 'corrected',
    });
    expect(replay(fromOtlp(turned)).runs[0]?.told).toEqual(later);
  });

  it('publishes the synthetic Agent SDK run as spans, without content', () => {
    const sample = readFileSync(
      new URL('../../schema/v1/samples/otel/agent-sdk.otlp.json', import.meta.url),
      'utf8',
    );
    expect(sample).toBe(`${JSON.stringify(toOtlp(tidy), null, 2)}\n`);
  });

  it('imports a trace another tool wrote, by the conventions alone', () => {
    const nano = (second: number) => `${BigInt(Date.parse(`2026-01-15T12:00:0${second}Z`)) * 1_000_000n}`;
    const value = (v: string | number | string[]) =>
      typeof v === 'number'
        ? { intValue: String(v) }
        : Array.isArray(v)
          ? { arrayValue: { values: v.map((each) => ({ stringValue: each })) } }
          : { stringValue: v };
    const span = (
      id: string,
      parent: string | undefined,
      name: string,
      from: number,
      to: number,
      attrs: Record<string, string | number | string[]>,
    ) => ({
      traceId: 'f'.repeat(32),
      spanId: id,
      ...(parent && { parentSpanId: parent }),
      name,
      kind: 1,
      startTimeUnixNano: nano(from),
      endTimeUnixNano: nano(to),
      attributes: Object.entries(attrs).map(([key, v]) => ({ key, value: value(v) })),
    });
    const otlp: Otlp = {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                span('a1', undefined, 'invoke_agent Weather', 0, 6, {
                  'gen_ai.operation.name': 'invoke_agent',
                  'gen_ai.agent.name': 'Weather',
                }),
                span('c1', 'a1', 'chat claude', 1, 2, {
                  'gen_ai.operation.name': 'chat',
                  'gen_ai.provider.name': 'anthropic',
                  'gen_ai.response.model': 'claude-opus-5-5',
                  'gen_ai.usage.input_tokens': 20,
                  'gen_ai.usage.output_tokens': 10,
                  'gen_ai.response.finish_reasons': ['tool_call'],
                  'gen_ai.input.messages': JSON.stringify([
                    { role: 'user', parts: [{ type: 'text', content: 'Weather in Paris?' }] },
                  ]),
                  'gen_ai.output.messages': JSON.stringify([
                    {
                      role: 'assistant',
                      parts: [
                        { type: 'text', content: 'Checking.' },
                        { type: 'tool_call', id: 'call_1', name: 'get_weather' },
                      ],
                    },
                  ]),
                }),
                span('t1', 'a1', 'execute_tool get_weather', 3, 4, {
                  'gen_ai.operation.name': 'execute_tool',
                  'gen_ai.tool.name': 'get_weather',
                  'gen_ai.tool.call.id': 'call_1',
                }),
                span('c2', 'a1', 'chat claude', 4, 5, {
                  'gen_ai.operation.name': 'chat',
                  'gen_ai.usage.input_tokens': 40,
                  'gen_ai.response.finish_reasons': ['stop'],
                  'gen_ai.output.messages': JSON.stringify([
                    { role: 'assistant', parts: [{ type: 'text', content: 'Sunny.' }] },
                  ]),
                }),
              ],
            },
          ],
        },
      ],
    };
    const record = fromOtlp(otlp);
    expect(validRecord(record), errorsOf(validRecord)).toBe(true);
    const model = replay(record);
    expect(model.runs[0]).toMatchObject({ id: 'a1', title: 'Weather' });
    expect(model.turns.map((turn) => [turn.speaker.kind, turn.text, turn.state])).toEqual([
      ['person', 'Weather in Paris?', 'done'],
      ['agent', 'Checking.Sunny.', 'done'],
    ]);
    expect(model.turns[1]!.steps[0]).toMatchObject({
      tool: { name: 'get_weather', call: 'call_1' },
      slot: { response: 1, call: 1 },
      state: 'ok',
    });
    expect(model.turns[1]).toMatchObject({ usage: { input: 60, output: 10 }, finish: 'stop' });
  });

  it('keeps what happens before its run starts, and a record with no runs', () => {
    const at = '2026-01-15T12:00:00Z';
    const record: RunRecord = {
      version: 1,
      source: { kind: 'hand' },
      events: [
        { type: 'doc.set', at, doc: { id: 'plan', title: 'Plan', sections: [] } },
        { type: 'turn.started', at, turn: { id: 't', run: 'r', speaker: { kind: 'agent', name: 'Claude' } } },
        { type: 'step.started', at, turn: 't', step: { id: 's', kind: 'command', label: 'Ran' } },
        { type: 'run.started', at, run: { id: 'r', title: 'Late' } },
        { type: 'step.ended', at, step: 's', state: 'ok' },
      ],
    };
    expect(canonicalText(canonical(fromOtlp(toOtlp(record, { content: true }))))).toBe(
      canonicalText(canonical(record)),
    );
    const docs: RunRecord = { version: 1, source: { kind: 'hand' }, events: [record.events[0]!] };
    expect(canonicalText(canonical(fromOtlp(toOtlp(docs, { content: true }))))).toBe(
      canonicalText(canonical(docs)),
    );
  });

  it('lets no free text out without content: titles, risks, suggestions, activity, names or unknown events', () => {
    const at = '2026-01-15T12:00:00Z';
    const record: RunRecord = {
      version: 1,
      source: { kind: 'hand' },
      title: 'Secret project',
      events: [
        { type: 'run.started', at, run: { id: 'r', title: 'Fix the vault', activity: 'Opening the vault' } },
        {
          type: 'run.started',
          at,
          run: {
            id: 'c',
            title: 'Read the vault notes',
            parent: 'r',
            fork: { reason: 'Read the vault notes' },
          },
        },
        { type: 'run.activity', at, run: 'r', activity: 'Reading vault.md' },
        { type: 'turn.started', at, turn: { id: 't', run: 'r', speaker: { kind: 'person', name: 'Robin' } } },
        {
          type: 'ask.opened',
          at,
          ask: {
            id: 'a',
            run: 'r',
            from: 'Claude',
            says: 'May I?',
            choices: [],
            waiting: 'blocked',
            risk: 'Deletes the vault',
            suggestions: [{ rule: 'Bash(rm vault)' }],
          },
        },
        { type: 'ask.closed', at, ask: 'a', state: 'answered', answer: { text: 'Fine', by: 'Robin' } },
        { type: 'doc.set', at, doc: { id: 'v', run: 'r', title: 'Vault plan', sections: [] } },
        { type: 'future.thing', at, secret: 'the vault code' } as unknown as RunEvent,
      ],
    };
    const text = JSON.stringify(toOtlp(record));
    for (const said of [
      'Secret project',
      'Fix the vault',
      'Opening the vault',
      'Read the vault notes',
      'Reading vault.md',
      'Robin',
      'Deletes the vault',
      'rm vault',
      'Fine',
      'Vault plan',
      'the vault code',
    ])
      expect(text, said).not.toContain(said);
  });

  it('writes each call’s span from when the agent got back to it, with its tool calls, and a step’s end once', () => {
    const spans = spansOf(toOtlp(records.twin!, { content: true }));
    const chats = spans.filter((span) => span.name.startsWith('chat'));
    const tools = spans.filter((span) => span.name.startsWith('execute_tool'));
    const lastTool = tools.map((span) => BigInt(span.endTimeUnixNano)).reduce((a, b) => (b > a ? b : a));
    expect(BigInt(chats[1]!.startTimeUnixNano)).toBe(lastTool);
    const output = JSON.parse(String(read(chats[0]!.attributes)['gen_ai.output.messages'])) as {
      parts: { type: string; name?: string }[];
    }[];
    expect(output[0]!.parts.filter((part) => part.type === 'tool_call').map((part) => part.name)).toEqual([
      'Read',
      'Bash',
    ]);
    expect(read(chats[1]!.attributes)['gen_ai.input.messages']).toBeUndefined();
    const twice: RunRecord = {
      ...records.twin!,
      events: [
        ...records.twin!.events,
        { type: 'step.ended', at: '2026-01-15T12:01:10Z', step: 'a-toolu-read', state: 'failed' },
      ],
    };
    const read2 = spansOf(toOtlp(twice)).find(
      (span) => read(span.attributes)['acta.step.id'] === 'a-toolu-read',
    )!;
    expect(read2.attributes.filter((each) => each.key === 'acta.step.end')).toHaveLength(1);
  });

  it('gives records with no session their own traces', () => {
    const one = toOtlp(records.twin!).resourceSpans[0]!.scopeSpans[0]!.spans[0]!.traceId;
    const other = toOtlp(records.messages!).resourceSpans[0]!.scopeSpans[0]!.spans[0]!.traceId;
    expect(one).not.toBe(other);
  });

  it('reads a foreign trace safely: a parent cycle, spans outside any agent, several questions, and bad times', () => {
    const value = (v: string | number) =>
      typeof v === 'number' ? { intValue: String(v) } : { stringValue: v };
    const span = (
      id: string,
      parent: string | undefined,
      name: string,
      from: string,
      to: string,
      attrs: Record<string, string | number>,
      status?: { code: number },
    ) => ({
      traceId: 'e'.repeat(32),
      spanId: id,
      ...(parent && { parentSpanId: parent }),
      name,
      kind: 1,
      startTimeUnixNano: from,
      endTimeUnixNano: to,
      attributes: Object.entries(attrs).map(([key, v]) => ({ key, value: value(v) })),
      ...(status && { status }),
    });
    const s = (second: number) => `${BigInt(Date.parse(`2026-01-15T12:00:0${second}Z`)) * 1_000_000n}`;
    const user = (text: string) =>
      JSON.stringify([{ role: 'user', parts: [{ type: 'text', content: text }] }]);
    const otlp: Otlp = {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                span(
                  'a1',
                  undefined,
                  'invoke_agent Helper',
                  s(0),
                  s(8),
                  { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': 'Helper' },
                  { code: 2 },
                ),
                span('c1', 'a1', 'chat', s(1), s(2), {
                  'gen_ai.operation.name': 'chat',
                  'gen_ai.input.messages': user('First?'),
                }),
                span('c2', 'a1', 'chat', s(3), s(4), {
                  'gen_ai.operation.name': 'chat',
                  'gen_ai.input.messages': user('Second?'),
                }),
                span('x1', 'x2', 'execute_tool loop', s(5), s(6), {
                  'gen_ai.operation.name': 'execute_tool',
                }),
                span('x2', 'x1', 'execute_tool loop', s(5), s(6), {
                  'gen_ai.operation.name': 'execute_tool',
                }),
                span('b1', undefined, 'chat', 'not a time', s(7), { 'gen_ai.operation.name': 'chat' }),
              ],
            },
          ],
        },
      ],
    };
    const record = fromOtlp(otlp);
    expect(validRecord(record), errorsOf(validRecord)).toBe(true);
    const model = replay(record);
    expect(model.runs.map((run) => [run.id, run.state])).toEqual([
      ['trace', 'done'],
      ['a1', 'failed'],
    ]);
    const helper = model.turns.filter((turn) => turn.run === 'a1');
    expect(helper.map((turn) => [turn.speaker.kind, turn.speaker.name, turn.text])).toEqual([
      ['person', 'You', 'First?'],
      ['agent', 'Helper', ''],
      ['person', 'You', 'Second?'],
      ['agent', 'Helper', ''],
    ]);
  });

  it('reads a span with no attributes, which OTLP allows', () => {
    const otlp = {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  traceId: 'a'.repeat(32),
                  spanId: 'b'.repeat(16),
                  name: 'chat',
                  kind: 3,
                  startTimeUnixNano: '1768478400000000000',
                  endTimeUnixNano: '1768478401000000000',
                },
              ],
            },
          ],
        },
      ],
    } as unknown as Otlp;
    expect(() => fromOtlp(otlp)).not.toThrow();
  });

  it('keeps a host’s needs, limits and fresh starts without their words or people’s names', () => {
    const text = JSON.stringify(toOtlp(host));
    for (const said of [
      'Basket total',
      'The fix waits',
      'The merge waits',
      'rounds once',
      'Robin',
      'Sam',
      'project',
      'onBehalfOf',
    ])
      expect(text, said).not.toContain(said);
    const back = fromOtlp(toOtlp(host));
    const types = new Set(back.events.map((event) => event.type));
    for (const type of [
      'limit.reported',
      'session.started',
      'ask.deferred',
      'ask.resumed',
      'ask.relayed',
      'ask.reminded',
    ])
      expect(types, type).toContain(type);
    const run = replay(back).runs[0]!;
    expect(run.limits?.map((limit) => [limit.window, limit.status])).toEqual([
      ['five_hour', 'warning'],
      ['seven_day', 'allowed'],
    ]);
    expect(run).toMatchObject({ kind: 'fix', origin: { run: 'p1' } });
  });
});
