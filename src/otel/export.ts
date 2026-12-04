import type { RunEvent, RunRecord } from '../record/events.ts';
import {
  attributes,
  nanos,
  SPAN_KIND,
  spanIdOf,
  STATUS,
  traceIdOf,
  type Otlp,
  type Span,
  type SpanEvent,
} from './otlp.ts';

export interface ExportOptions {
  content?: boolean;
}

type Of<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>;

interface RunSpan {
  span: Span;
  agent: string;
  told?: { name: string; version: string };
  last: string;
}

function bare(event: RunEvent): RunEvent | null {
  switch (event.type) {
    case 'turn.text':
      return null;
    case 'turn.ended': {
      const { output: _output, ...rest } = event;
      return rest;
    }
    case 'ask.opened': {
      const { command: _command, title: _title, why: _why, input: _input, ...ask } = event.ask;
      return {
        ...event,
        ask: { ...ask, says: '', choices: ask.choices.map((choice) => ({ ...choice, label: '' })) },
      };
    }
    case 'ask.closed': {
      if (!event.answer) return event;
      const { text: _text, input: _input, ...answer } = event.answer;
      return { ...event, answer };
    }
    case 'doc.set':
      return { ...event, doc: { ...event.doc, sections: [] } };
    case 'todo.set':
      return { ...event, items: event.items.map((item) => ({ text: '', state: item.state })) };
    default:
      return event;
  }
}

const json = (value: unknown): string => JSON.stringify(value);

export function toOtlp(record: RunRecord, options: ExportOptions = {}): Otlp {
  const content = options.content === true;
  const traceId = traceIdOf(record.source?.session ?? record.title ?? 'record');
  const runs = new Map<string, RunSpan>();
  const turnRun = new Map<string, string>();
  const turnSpeaker = new Map<string, { kind: string; name: string }>();
  const askRun = new Map<string, string>();
  const steps = new Map<string, Span>();
  const said = new Map<string, Map<number, string>>();
  const lastPerson = new Map<string, string>();
  const callEnd = new Map<string, string>();
  const spans: Span[] = [];
  const conversation = record.source?.session;
  const first = (): RunSpan | undefined => runs.values().next().value;

  const touch = (run: RunSpan | undefined, at: string) => {
    if (run && Date.parse(at) > Date.parse(run.last)) run.last = at;
  };
  const note = (run: RunSpan | undefined, event: RunEvent, seq: number) => {
    const kept = content ? event : bare(event);
    if (!run || !kept) return;
    const { type, at, ...rest } = kept;
    const item: SpanEvent = {
      timeUnixNano: nanos(at),
      name: `acta.${type}`,
      attributes: attributes({ 'acta.seq': seq, 'acta.event': json(rest) }),
    };
    run.span.events = [...(run.span.events ?? []), item];
    touch(run, at);
  };

  const runStarted = (event: Of<'run.started'>, seq: number) => {
    const { run } = event;
    if (runs.has(run.id)) return;
    const parent = run.fork?.step ? steps.get(run.fork.step) : runs.get(run.parent ?? '')?.span;
    const agent = run.told?.role.id ?? run.title;
    const span: Span = {
      traceId,
      spanId: spanIdOf(`run:${run.id}`),
      ...(parent && { parentSpanId: parent.spanId }),
      name: `invoke_agent ${agent}`,
      kind: SPAN_KIND.internal,
      startTimeUnixNano: nanos(event.at),
      endTimeUnixNano: nanos(event.at),
      attributes: attributes({
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.name': agent,
        'gen_ai.conversation.id': conversation,
        'gen_ai.request.model': run.model,
        'acta.run.id': run.id,
        'acta.run.title': run.title,
        'acta.run.parent': run.parent,
        'acta.run.cwd': run.cwd,
        'acta.told.role.id': run.told?.role.id,
        'acta.told.role.version': run.told?.role.version,
        'acta.told.role.hash': run.told?.role.hash,
        'acta.told.rendering': run.told?.rendering,
        'acta.told.target': run.told?.target,
        'acta.seq': seq,
        'acta.run': json(run),
      }),
    };
    if (parent && run.fork?.step) {
      const quorum = run.join?.quorum;
      parent.attributes.push(
        ...attributes({
          'gen_ai.transfer.mode': quorum && quorum !== 'none' ? 'return_to_caller' : 'pass_control',
          'gen_ai.transfer.target.name': agent,
        }),
      );
    }
    spans.push(span);
    runs.set(run.id, {
      span,
      agent,
      last: event.at,
      ...(run.told && { told: { name: run.told.role.id, version: String(run.told.role.version) } }),
    });
  };

  const stepStarted = (event: Of<'step.started'>, seq: number) => {
    const runId = turnRun.get(event.turn);
    const owner = runs.get(runId ?? '');
    if (!owner || steps.has(event.step.id)) return;
    const { step } = event;
    const tool = step.tool?.name;
    const span: Span = {
      traceId,
      spanId: spanIdOf(`step:${step.id}`),
      parentSpanId: owner.span.spanId,
      name: tool ? `execute_tool ${tool}` : `acta.step ${step.kind}`,
      kind: SPAN_KIND.internal,
      startTimeUnixNano: nanos(event.at),
      endTimeUnixNano: nanos(event.at),
      attributes: attributes({
        ...(tool && {
          'gen_ai.operation.name': 'execute_tool',
          'gen_ai.tool.name': tool,
          'gen_ai.tool.call.id': step.tool?.call,
          'gen_ai.tool.call.arguments':
            content && step.tool?.input !== undefined ? json(step.tool.input) : undefined,
        }),
        'acta.step.id': step.id,
        'acta.step.kind': step.kind,
        'acta.turn.id': event.turn,
        'acta.seq': seq,
        'acta.step': json(
          content ? step : { ...step, label: '', tool: step.tool && { ...step.tool, input: undefined } },
        ),
      }),
    };
    steps.set(step.id, span);
    spans.push(span);
    touch(owner, event.at);
  };

  const stepEnded = (event: Of<'step.ended'>, seq: number) => {
    const span = steps.get(event.step);
    if (!span) return;
    const { type: _type, at, step: _step, ...end } = event;
    const kept = content ? end : { ...end, detail: undefined };
    span.endTimeUnixNano = nanos(at);
    span.attributes.push(
      ...attributes({
        'acta.step.state': event.state,
        'acta.step.reason': event.reason,
        'acta.seq.ended': seq,
        'acta.step.end': json(kept),
        'gen_ai.tool.call.result': content && event.detail ? event.detail : undefined,
        'error.type': event.state === 'ok' ? undefined : (event.reason ?? event.state),
      }),
    );
    if (event.state !== 'ok')
      span.status = { code: STATUS.error, ...(event.reason && { message: event.reason }) };
    for (const owner of runs.values()) if (owner.span.spanId === span.parentSpanId) touch(owner, at);
  };

  const usage = (event: Of<'turn.usage'>, seq: number) => {
    const runId = turnRun.get(event.turn);
    const owner = runs.get(runId ?? '');
    if (!owner) return;
    const { type: _type, at, ...call } = event;
    const start = callEnd.get(event.turn) ?? at;
    callEnd.set(event.turn, at);
    const text = event.response === undefined ? undefined : said.get(event.turn)?.get(event.response);
    const person = lastPerson.get(runId ?? '');
    const span: Span = {
      traceId,
      spanId: spanIdOf(`call:${event.turn}:${seq}`),
      parentSpanId: owner.span.spanId,
      name: `chat${event.model ? ` ${event.model}` : ''}`,
      kind: SPAN_KIND.client,
      startTimeUnixNano: nanos(start),
      endTimeUnixNano: nanos(at),
      attributes: attributes({
        'gen_ai.operation.name': 'chat',
        'gen_ai.provider.name': event.provider,
        'gen_ai.request.model': event.model,
        'gen_ai.response.model': event.model,
        'gen_ai.response.id': event.id,
        'gen_ai.response.finish_reasons': event.finish ? [event.finish] : undefined,
        'gen_ai.usage.input_tokens': event.usage.input,
        'gen_ai.usage.output_tokens': event.usage.output,
        'gen_ai.usage.cache_read.input_tokens': event.usage.cacheRead,
        'gen_ai.usage.cache_write.input_tokens': event.usage.cacheWrite,
        'gen_ai.usage.reasoning.output_tokens': event.usage.reasoning,
        'gen_ai.conversation.id': conversation,
        'gen_ai.prompt.name': owner.told?.name,
        'gen_ai.prompt.version': owner.told?.version,
        'gen_ai.input.messages':
          content && person
            ? json([{ role: 'user', parts: [{ type: 'text', content: person }] }])
            : undefined,
        'gen_ai.output.messages':
          content && text
            ? json([
                { role: 'assistant', parts: [{ type: 'text', content: text }], finish_reason: event.finish },
              ])
            : undefined,
        'acta.turn.id': event.turn,
        'acta.seq': seq,
        'acta.usage': json(call),
      }),
    };
    spans.push(span);
    touch(owner, at);
  };

  record.events.forEach((event, seq) => {
    switch (event.type) {
      case 'run.started':
        return runStarted(event, seq);
      case 'step.started':
        return stepStarted(event, seq);
      case 'step.ended':
        return stepEnded(event, seq);
      case 'turn.usage':
        return usage(event, seq);
      case 'turn.started':
        turnRun.set(event.turn.id, event.turn.run);
        turnSpeaker.set(event.turn.id, event.turn.speaker);
        return note(runs.get(event.turn.run), event, seq);
      case 'turn.text': {
        const runId = turnRun.get(event.turn);
        if (event.response !== undefined && !event.partial) {
          const pieces = said.get(event.turn) ?? new Map<number, string>();
          const before = event.mode === 'append' ? (pieces.get(event.response) ?? '') : '';
          pieces.set(event.response, before + event.text);
          said.set(event.turn, pieces);
        }
        if (turnSpeaker.get(event.turn)?.kind === 'person' && runId) lastPerson.set(runId, event.text);
        return note(runs.get(runId ?? ''), event, seq);
      }
      case 'turn.activity':
      case 'turn.ended':
        return note(runs.get(turnRun.get(event.turn) ?? ''), event, seq);
      case 'ask.opened':
        askRun.set(event.ask.id, event.ask.run);
        return note(runs.get(event.ask.run) ?? first(), event, seq);
      case 'ask.closed':
        return note(runs.get(askRun.get(event.ask) ?? '') ?? first(), event, seq);
      case 'doc.set':
        return note(runs.get(event.doc.run ?? '') ?? first(), event, seq);
      case 'run.state':
      case 'run.activity':
      case 'todo.set':
      case 'checkpoint':
      case 'checkpoint.restored':
      case 'context.compacted':
        return note(runs.get(event.run), event, seq);
      default:
        return note(first(), event as RunEvent, seq);
    }
  });

  for (const owner of runs.values()) {
    owner.span.endTimeUnixNano = nanos(owner.last);
    const states = (owner.span.events ?? []).filter((each) => each.name === 'acta.run.state');
    const last = states.at(-1)?.attributes.find((each) => each.key === 'acta.event')?.value;
    const state =
      last && 'stringValue' in last ? (JSON.parse(last.stringValue) as { state: string }).state : 'working';
    owner.span.attributes.push(...attributes({ 'acta.run.state': state }));
    if (state === 'failed') owner.span.status = { code: STATUS.error };
  }

  return {
    resourceSpans: [
      {
        resource: {
          attributes: attributes({
            'service.name': record.source?.kind ?? 'acta',
            'acta.source': record.source ? json(record.source) : undefined,
            'acta.record.title': record.title,
          }),
        },
        scopeSpans: [{ scope: { name: '@kurvball/acta' }, spans }],
      },
    ],
  };
}
