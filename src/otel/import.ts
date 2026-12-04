import type { RunEvent, RunRecord, Source } from '../record/events.ts';
import { scrubJson } from '../scrub/scrub.ts';
import { read, timeOf, type Otlp, type Span } from './otlp.ts';

type Loose = Record<string, unknown>;

const parsed = (value: unknown): unknown => {
  if (typeof value !== 'string') return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
};

const words = (value: unknown): string => (typeof value === 'string' ? value : '');

function spansIn(otlp: Otlp): Span[] {
  return (otlp.resourceSpans ?? []).flatMap((resource) =>
    (resource.scopeSpans ?? []).flatMap((scope) => scope.spans ?? []),
  );
}

function fromActa(spans: Span[]): RunEvent[] {
  const found: { seq: number; event: RunEvent }[] = [];
  const add = (seq: unknown, event: unknown) => {
    if (typeof seq === 'number') found.push({ seq, event: event as RunEvent });
  };
  for (const span of spans) {
    const own = read(span.attributes);
    const start = timeOf(span.startTimeUnixNano);
    if (own['acta.run'] !== undefined)
      add(own['acta.seq'], { type: 'run.started', at: start, run: parsed(own['acta.run']) });
    if (own['acta.step'] !== undefined) {
      add(own['acta.seq'], {
        type: 'step.started',
        at: start,
        turn: own['acta.turn.id'],
        step: parsed(own['acta.step']),
      });
      if (own['acta.step.end'] !== undefined)
        add(own['acta.seq.ended'], {
          type: 'step.ended',
          at: timeOf(span.endTimeUnixNano),
          step: own['acta.step.id'],
          ...(parsed(own['acta.step.end']) as Loose),
        });
    }
    if (own['acta.usage'] !== undefined)
      add(own['acta.seq'], {
        type: 'turn.usage',
        at: timeOf(span.endTimeUnixNano),
        ...(parsed(own['acta.usage']) as Loose),
      });
    for (const item of span.events ?? []) {
      const fields = read(item.attributes);
      if (!item.name.startsWith('acta.')) continue;
      add(fields['acta.seq'], {
        type: item.name.slice('acta.'.length),
        at: timeOf(item.timeUnixNano),
        ...(parsed(fields['acta.event']) as Loose),
      });
    }
  }
  return found.sort((a, b) => a.seq - b.seq).map(({ event }) => event);
}

const ENDINGS: Record<string, { state: 'done' | 'failed'; reason?: string }> = {
  length: { state: 'failed', reason: 'max-tokens' },
  max_tokens: { state: 'failed', reason: 'max-tokens' },
  content_filter: { state: 'failed', reason: 'refusal' },
  refusal: { state: 'failed', reason: 'refusal' },
  error: { state: 'failed', reason: 'error' },
};

interface Part {
  type?: string;
  content?: unknown;
  id?: string;
  name?: string;
}

const partsOf = (value: unknown, role: string): Part[] =>
  (Array.isArray(parsed(value)) ? (parsed(value) as Loose[]) : [])
    .filter((message) => message.role === role)
    .flatMap((message) => (Array.isArray(message.parts) ? (message.parts as Part[]) : []));

function fromConventions(spans: Span[]): RunEvent[] {
  const events: { at: string; order: number; event: RunEvent }[] = [];
  const emit = (event: RunEvent) => events.push({ at: event.at, order: events.length, event });
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const operation = (span: Span): string =>
    words(read(span.attributes)['gen_ai.operation.name']) || span.name.split(' ')[0]!;
  const agents = spans.filter((span) => operation(span) === 'invoke_agent');
  const runOf = (span: Span | undefined): string => {
    let at = span;
    while (at) {
      if (operation(at) === 'invoke_agent') return at.spanId;
      at = at.parentSpanId ? byId.get(at.parentSpanId) : undefined;
    }
    return 'trace';
  };
  const ordered = [...spans].sort((a, b) =>
    Number(BigInt(a.startTimeUnixNano) - BigInt(b.startTimeUnixNano)),
  );
  const first = ordered[0];
  if (!first) return [];
  if (agents.length === 0)
    emit({
      type: 'run.started',
      at: timeOf(first.startTimeUnixNano),
      run: { id: 'trace', title: 'OpenTelemetry trace' },
    });
  for (const span of ordered.filter((each) => operation(each) === 'invoke_agent')) {
    const own = read(span.attributes);
    const parentSpan = span.parentSpanId ? byId.get(span.parentSpanId) : undefined;
    const title = words(own['gen_ai.agent.name']) || span.name;
    const parent = parentSpan ? runOf(parentSpan) : undefined;
    const step = parentSpan && operation(parentSpan) === 'execute_tool' ? parentSpan.spanId : undefined;
    emit({
      type: 'run.started',
      at: timeOf(span.startTimeUnixNano),
      run: {
        id: span.spanId,
        title,
        ...(parent && parent !== 'trace' && { parent }),
        ...(step && { fork: { reason: title, step } }),
        ...(words(own['gen_ai.request.model']) && { model: words(own['gen_ai.request.model']) }),
      },
    });
  }
  const turns = new Map<
    string,
    { id: string; responses: number; calls: Map<string, { response: number; call: number }> }
  >();
  const turnOf = (run: string, at: string) => {
    let turn = turns.get(run);
    if (!turn) {
      turn = { id: `${run}:agent`, responses: 0, calls: new Map() };
      turns.set(run, turn);
      emit({
        type: 'turn.started',
        at,
        turn: { id: turn.id, run, speaker: { kind: 'agent', name: 'Agent' } },
      });
    }
    return turn;
  };
  let finish: { run: string; at: string; word: string }[] = [];
  for (const span of ordered.filter((each) => operation(each) === 'chat')) {
    const own = read(span.attributes);
    const run = runOf(span);
    const start = timeOf(span.startTimeUnixNano);
    const end = timeOf(span.endTimeUnixNano);
    if (!turns.has(run)) {
      const said = partsOf(own['gen_ai.input.messages'], 'user')
        .filter((part) => part.type === 'text')
        .map((part) => words(part.content))
        .join('\n\n');
      if (said) {
        const id = `${run}:person`;
        emit({
          type: 'turn.started',
          at: start,
          turn: { id, run, speaker: { kind: 'person', name: 'You' } },
        });
        emit({ type: 'turn.text', at: start, turn: id, text: said, mode: 'replace' });
        emit({ type: 'turn.ended', at: start, turn: id, state: 'done' });
      }
    }
    const turn = turnOf(run, start);
    turn.responses += 1;
    const response = turn.responses;
    let calls = 0;
    for (const part of partsOf(own['gen_ai.output.messages'], 'assistant')) {
      if (part.type === 'text' && words(part.content))
        emit({
          type: 'turn.text',
          at: end,
          turn: turn.id,
          text: words(part.content),
          mode: 'append',
          response,
        });
      if (part.type === 'tool_call' && part.id) {
        calls += 1;
        turn.calls.set(part.id, { response, call: calls });
      }
    }
    const reasons = own['gen_ai.response.finish_reasons'];
    const word = Array.isArray(reasons) ? words(reasons.at(-1)) : '';
    const model = words(own['gen_ai.response.model']) || words(own['gen_ai.request.model']);
    const count = (key: string) => (typeof own[key] === 'number' ? (own[key] as number) : undefined);
    const usage = {
      input: count('gen_ai.usage.input_tokens'),
      output: count('gen_ai.usage.output_tokens'),
      cacheRead: count('gen_ai.usage.cache_read.input_tokens'),
      cacheWrite: count('gen_ai.usage.cache_write.input_tokens'),
      reasoning: count('gen_ai.usage.reasoning.output_tokens'),
    };
    emit({
      type: 'turn.usage',
      at: end,
      turn: turn.id,
      response,
      ...(words(own['gen_ai.response.id']) && { id: words(own['gen_ai.response.id']) }),
      ...(model && { model }),
      ...(words(own['gen_ai.provider.name']) && { provider: words(own['gen_ai.provider.name']) }),
      ...(word && { finish: word }),
      usage: Object.fromEntries(Object.entries(usage).filter(([, value]) => value !== undefined)),
    });
    finish = [...finish.filter((each) => each.run !== run), { run, at: end, word }];
  }
  for (const span of ordered.filter((each) => operation(each) === 'execute_tool')) {
    const own = read(span.attributes);
    const run = runOf(span.parentSpanId ? byId.get(span.parentSpanId) : undefined);
    const turn = turnOf(run, timeOf(span.startTimeUnixNano));
    const name = words(own['gen_ai.tool.name']) || span.name.replace(/^execute_tool\s*/, '') || 'tool';
    const call = words(own['gen_ai.tool.call.id']);
    const slot = call ? turn.calls.get(call) : undefined;
    const input = parsed(own['gen_ai.tool.call.arguments']);
    const failed = span.status?.code === 2;
    emit({
      type: 'step.started',
      at: timeOf(span.startTimeUnixNano),
      turn: turn.id,
      step: {
        id: span.spanId,
        kind: 'tool',
        label: name,
        tool: { name, ...(call && { call }), ...(input !== undefined && { input }) },
        ...(slot && { slot }),
      },
    });
    const detail = words(own['gen_ai.tool.call.result']);
    emit({
      type: 'step.ended',
      at: timeOf(span.endTimeUnixNano),
      step: span.spanId,
      state: failed ? 'failed' : 'ok',
      ...(detail && { detail }),
    });
  }
  for (const each of finish) {
    const ending = ENDINGS[each.word] ?? { state: 'done' as const };
    const turn = turns.get(each.run);
    if (turn)
      emit({
        type: 'turn.ended',
        at: each.at,
        turn: turn.id,
        state: ending.state,
        ...(ending.reason && { reason: ending.reason }),
      });
  }
  return events
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.order - b.order)
    .map(({ event }) => event);
}

export interface ImportOptions {
  scrub?: boolean;
}

export function fromOtlp(otlp: Otlp, options: ImportOptions = {}): RunRecord {
  const spans = spansIn(otlp);
  const resource = read(otlp.resourceSpans?.[0]?.resource?.attributes);
  const acta = spans.some((span) => span.attributes.some((each) => each.key === 'acta.run'));
  const session = spans
    .map((span) => words(read(span.attributes)['gen_ai.conversation.id']))
    .find((each) => each !== '');
  const source: Source = { kind: 'otel', ...(session && { session }) };
  const title = words(resource['acta.record.title']);
  const made: RunRecord = {
    version: 1,
    source,
    ...(title && { title }),
    events: acta ? fromActa(spans) : fromConventions(spans),
  };
  return options.scrub === false ? made : scrubJson(made);
}
