import type { RunEvent } from '../record/events.ts';
import { read, timeOf, type Span } from './otlp.ts';

type Loose = Record<string, unknown>;

export const parsed = (value: unknown): unknown => {
  if (typeof value !== 'string') return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
};

export const words = (value: unknown): string => (typeof value === 'string' ? value : '');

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
}

const partsOf = (value: unknown, role: string): Part[] => {
  const messages = parsed(value);
  return (Array.isArray(messages) ? (messages as Loose[]) : [])
    .filter((message) => message.role === role)
    .flatMap((message) => (Array.isArray(message.parts) ? (message.parts as Part[]) : []));
};

const failed = (span: Span): boolean =>
  (span.status?.code as unknown) === 2 || (span.status?.code as unknown) === 'STATUS_CODE_ERROR';

const nano = (value: string | undefined): bigint => {
  try {
    return BigInt(value ?? '0');
  } catch {
    return 0n;
  }
};

interface Open {
  id: string;
  responses: number;
  calls: Map<string, { response: number; call: number }>;
  last: { at: string; word: string };
}

export function fromConventions(spans: Span[]): RunEvent[] {
  const events: { at: string; order: number; event: RunEvent }[] = [];
  const emit = (event: RunEvent) => events.push({ at: event.at, order: events.length, event });
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const operation = (span: Span): string =>
    words(read(span.attributes)['gen_ai.operation.name']) || (span.name ?? '').split(' ')[0]!;
  const runOf = (span: Span | undefined): string => {
    const seen = new Set<string>();
    let at = span;
    while (at && !seen.has(at.spanId)) {
      if (operation(at) === 'invoke_agent') return at.spanId;
      seen.add(at.spanId);
      at = at.parentSpanId ? byId.get(at.parentSpanId) : undefined;
    }
    return 'trace';
  };
  const ordered = [...spans].sort((a, b) => {
    const gap = nano(a.startTimeUnixNano) - nano(b.startTimeUnixNano);
    return gap < 0n ? -1 : gap > 0n ? 1 : 0;
  });
  const first = ordered[0];
  if (!first) return [];
  const start = (span: Span) => timeOf(span.startTimeUnixNano);
  const end = (span: Span) => timeOf(span.endTimeUnixNano ?? span.startTimeUnixNano);
  const agents = ordered.filter((span) => operation(span) === 'invoke_agent');
  const names = new Map(
    agents.map((span) => [span.spanId, words(read(span.attributes)['gen_ai.agent.name'])]),
  );
  const rest = ordered.filter((span) => operation(span) !== 'invoke_agent');
  if (rest.some((span) => runOf(span) === 'trace')) {
    emit({ type: 'run.started', at: start(first), run: { id: 'trace', title: 'OpenTelemetry trace' } });
  }
  for (const span of agents) {
    const own = read(span.attributes);
    const parentSpan = span.parentSpanId ? byId.get(span.parentSpanId) : undefined;
    const title = names.get(span.spanId) || span.name;
    const parent = parentSpan ? runOf(parentSpan) : undefined;
    const step = parentSpan && operation(parentSpan) === 'execute_tool' ? parentSpan.spanId : undefined;
    const model = words(own['gen_ai.request.model']);
    emit({
      type: 'run.started',
      at: start(span),
      run: {
        id: span.spanId,
        title,
        ...(parent && parent !== span.spanId && { parent }),
        ...(step && { fork: { reason: title, step } }),
        ...(model && { model }),
      },
    });
  }

  const open = new Map<string, Open>();
  const said = new Map<string, string>();
  let turns = 0;
  const close = (run: string) => {
    const turn = open.get(run);
    if (!turn) return;
    const ending = ENDINGS[turn.last.word] ?? { state: 'done' as const };
    emit({
      type: 'turn.ended',
      at: turn.last.at,
      turn: turn.id,
      state: ending.state,
      ...(ending.reason && { reason: ending.reason }),
    });
    open.delete(run);
  };
  const agentTurn = (run: string, at: string): Open => {
    let turn = open.get(run);
    if (!turn) {
      turns += 1;
      turn = { id: `${run}:t${turns}`, responses: 0, calls: new Map(), last: { at, word: '' } };
      open.set(run, turn);
      emit({
        type: 'turn.started',
        at,
        turn: { id: turn.id, run, speaker: { kind: 'agent', name: names.get(run) || 'Agent' } },
      });
    }
    return turn;
  };

  const chat = (span: Span) => {
    const own = read(span.attributes);
    const run = runOf(span);
    const asked = partsOf(own['gen_ai.input.messages'], 'user')
      .filter((part) => part.type === 'text')
      .map((part) => words(part.content))
      .join('\n\n');
    if (asked && asked !== said.get(run)) {
      close(run);
      said.set(run, asked);
      turns += 1;
      const id = `${run}:t${turns}`;
      emit({
        type: 'turn.started',
        at: start(span),
        turn: { id, run, speaker: { kind: 'person', name: 'You' } },
      });
      emit({ type: 'turn.text', at: start(span), turn: id, text: asked, mode: 'replace' });
      emit({ type: 'turn.ended', at: start(span), turn: id, state: 'done' });
    }
    const turn = agentTurn(run, start(span));
    turn.responses += 1;
    const response = turn.responses;
    let calls = 0;
    for (const part of partsOf(own['gen_ai.output.messages'], 'assistant')) {
      if (part.type === 'text' && words(part.content))
        emit({
          type: 'turn.text',
          at: end(span),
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
    const usage = Object.fromEntries(
      Object.entries({
        input: count('gen_ai.usage.input_tokens'),
        output: count('gen_ai.usage.output_tokens'),
        cacheRead: count('gen_ai.usage.cache_read.input_tokens'),
        cacheWrite: count('gen_ai.usage.cache_write.input_tokens'),
        reasoning: count('gen_ai.usage.reasoning.output_tokens'),
      }).filter(([, value]) => value !== undefined),
    );
    emit({
      type: 'turn.usage',
      at: end(span),
      turn: turn.id,
      response,
      ...(words(own['gen_ai.response.id']) && { id: words(own['gen_ai.response.id']) }),
      ...(model && { model }),
      ...(words(own['gen_ai.provider.name']) && { provider: words(own['gen_ai.provider.name']) }),
      ...(word && { finish: word }),
      usage,
    });
    turn.last = { at: end(span), word };
  };

  const tool = (span: Span) => {
    const own = read(span.attributes);
    const run = runOf(span);
    const turn = open.get(run) ?? agentTurn(run, start(span));
    const name = words(own['gen_ai.tool.name']) || span.name.replace(/^execute_tool\s*/, '') || 'tool';
    const call = words(own['gen_ai.tool.call.id']);
    const slot = call ? turn.calls.get(call) : undefined;
    const input = parsed(own['gen_ai.tool.call.arguments']);
    const detail = words(own['gen_ai.tool.call.result']);
    emit({
      type: 'step.started',
      at: start(span),
      turn: turn.id,
      step: {
        id: span.spanId,
        kind: 'tool',
        label: name,
        tool: { name, ...(call && { call }), ...(input !== undefined && { input }) },
        ...(slot && { slot }),
      },
    });
    emit({
      type: 'step.ended',
      at: end(span),
      step: span.spanId,
      state: failed(span) ? 'failed' : 'ok',
      ...(detail && { detail }),
    });
    if (Date.parse(end(span)) > Date.parse(turn.last.at)) turn.last = { ...turn.last, at: end(span) };
  };

  for (const span of rest) {
    if (operation(span) === 'chat') chat(span);
    else if (operation(span) === 'execute_tool') tool(span);
  }
  for (const run of open.keys()) close(run);
  const last = ordered.reduce((latest, span) =>
    nano(span.endTimeUnixNano) > nano(latest.endTimeUnixNano) ? span : latest,
  );
  if (rest.some((span) => runOf(span) === 'trace'))
    emit({ type: 'run.state', at: end(last), run: 'trace', state: 'done' });
  for (const span of agents)
    emit({
      type: 'run.state',
      at: end(span),
      run: span.spanId,
      state: failed(span) ? 'failed' : 'done',
      ...(failed(span) && { reason: 'error' }),
    });
  return events
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.order - b.order)
    .map(({ event }) => event);
}
