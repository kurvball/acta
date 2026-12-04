import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tidy } from '../../test/records/agent-sdk.ts';
import { exchanges } from '../../test/records/messages.ts';
import { twin } from '../../test/records/twins.ts';
import { errorsOf, validRecord } from '../../test/schema.ts';
import { canonical, canonicalText } from '../canonical/canonical.ts';
import { fromMessages } from '../messages/messages.ts';
import type { RunRecord } from '../record/events.ts';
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
});
