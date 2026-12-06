import type { RunEvent, RunRecord } from '../record/events.ts';
import { bare, type Bare } from './bare.ts';
import { attributes, nanos, SPAN_KIND, spanIdOf, STATUS, traceIdOf, type Otlp, type Span } from './otlp.ts';

export interface ExportOptions {
  content?: boolean;
}

type Of<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>;

interface RunSpan {
  span: Span;
  told?: { name: string; version: string };
  state: string;
  reason?: string;
}

interface Called {
  id?: string;
  name: string;
  input?: unknown;
}

const json = (value: unknown): string => JSON.stringify(value);

function put(span: Span, entries: Record<string, unknown>): void {
  const added = attributes(entries);
  const keys = new Set(added.map((each) => each.key));
  span.attributes = [...span.attributes.filter((each) => !keys.has(each.key)), ...added];
}

const later = (a: string, b: string): string => (BigInt(b) > BigInt(a) ? b : a);
const earlier = (a: string, b: string): string => (BigInt(b) < BigInt(a) ? b : a);

export function toOtlp(record: RunRecord, options: ExportOptions = {}): Otlp {
  const content = options.content === true;
  const traceId = traceIdOf(record.source?.session ?? json(record.events));
  const conversation = record.source?.session;
  const spans: Span[] = [];
  const runs = new Map<string, RunSpan>();
  const turnRun = new Map<string, string>();
  const turnSpeaker = new Map<string, string>();
  const askRun = new Map<string, string>();
  const steps = new Map<string, { span: Span; turn: string }>();
  const said = new Map<string, Map<number, string>>();
  const called = new Map<string, Map<number, Called[]>>();
  const person = new Map<string, { text: string; used: boolean }>();
  const busy = new Map<string, string>();
  let holder: Span | undefined;

  const shown = (event: RunEvent): Bare | null => (content ? (event as Bare) : bare(event));
  const stretch = (span: Span, at: string) => {
    const time = nanos(at);
    span.startTimeUnixNano = earlier(span.startTimeUnixNano, time);
    span.endTimeUnixNano = later(span.endTimeUnixNano, time);
  };
  const recordSpan = (at: string): Span => {
    if (!holder) {
      holder = {
        traceId,
        spanId: spanIdOf('record'),
        name: 'acta.record',
        kind: SPAN_KIND.internal,
        startTimeUnixNano: nanos(at),
        endTimeUnixNano: nanos(at),
        attributes: attributes({ 'gen_ai.conversation.id': conversation }),
      };
      spans.push(holder);
    }
    return holder;
  };
  const home = (run: string | undefined, at: string): Span => runs.get(run ?? '')?.span ?? recordSpan(at);

  const note = (run: string | undefined, event: RunEvent, seq: number) => {
    const kept = shown(event);
    if (!kept) return;
    const { type, at, ...rest } = kept;
    const span = home(run, at);
    span.events = [
      ...(span.events ?? []),
      {
        timeUnixNano: nanos(at),
        name: `acta.${type}`,
        attributes: attributes({ 'acta.seq': seq, 'acta.event': json(rest) }),
      },
    ];
    stretch(span, at);
  };

  const runStarted = (event: Of<'run.started'>, seq: number) => {
    const { run } = event;
    if (runs.has(run.id)) return note(run.id, event, seq);
    const parent = (run.fork?.step && steps.get(run.fork.step)?.span) || runs.get(run.parent ?? '')?.span;
    const agent = run.told?.role.id ?? (content ? run.title : undefined);
    const kept = shown(event) as Of<'run.started'>;
    const span: Span = {
      traceId,
      spanId: spanIdOf(`run:${run.id}`),
      ...(parent && { parentSpanId: parent.spanId }),
      name: agent ? `invoke_agent ${agent}` : 'invoke_agent',
      kind: SPAN_KIND.internal,
      startTimeUnixNano: nanos(event.at),
      endTimeUnixNano: nanos(event.at),
      attributes: attributes({
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.name': agent,
        'gen_ai.conversation.id': conversation,
        'gen_ai.request.model': run.model,
        'acta.run.id': run.id,
        'acta.run.title': content ? run.title : undefined,
        'acta.run.parent': run.parent,
        'acta.run.cwd': run.cwd,
        'acta.told.role.id': run.told?.role.id,
        'acta.told.role.version': run.told?.role.version,
        'acta.told.role.hash': run.told?.role.hash,
        'acta.told.rendering': run.told?.rendering,
        'acta.told.target': run.told?.target,
        'acta.told.turn': run.told?.turn,
        'acta.seq': seq,
        'acta.run': json(kept.run),
      }),
    };
    if (parent && run.fork?.step) {
      const quorum = run.join?.quorum;
      put(parent, {
        'gen_ai.transfer.mode': quorum && quorum !== 'none' ? 'return_to_caller' : 'pass_control',
        'gen_ai.transfer.target.name': agent,
      });
    }
    spans.push(span);
    runs.set(run.id, {
      span,
      state: run.state ?? 'working',
      ...(run.told && { told: { name: run.told.role.id, version: String(run.told.role.version) } }),
    });
  };

  const stepStarted = (event: Of<'step.started'>, seq: number) => {
    if (!turnRun.has(event.turn) || steps.has(event.step.id))
      return note(turnRun.get(event.turn), event, seq);
    const { step } = event;
    const owner = home(turnRun.get(event.turn), event.at);
    const tool = step.tool?.name;
    const kept = shown(event) as Of<'step.started'>;
    const span: Span = {
      traceId,
      spanId: spanIdOf(`step:${step.id}`),
      parentSpanId: owner.spanId,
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
        'acta.step': json(kept.step),
      }),
    };
    if (step.slot && tool) {
      const pieces = called.get(event.turn) ?? new Map<number, Called[]>();
      pieces.set(step.slot.response, [
        ...(pieces.get(step.slot.response) ?? []),
        { name: tool, ...(step.tool?.call && { id: step.tool.call }), input: step.tool?.input },
      ]);
      called.set(event.turn, pieces);
    }
    steps.set(step.id, { span, turn: event.turn });
    spans.push(span);
    stretch(owner, event.at);
  };

  const stepEnded = (event: Of<'step.ended'>, seq: number) => {
    const found = steps.get(event.step);
    if (!found) return note(undefined, event, seq);
    const { span } = found;
    const { type: _type, at, step: _step, ...end } = shown(event) as Of<'step.ended'>;
    span.endTimeUnixNano = later(span.startTimeUnixNano, nanos(at));
    busy.set(found.turn, at);
    put(span, {
      'acta.step.state': event.state,
      'acta.step.reason': event.reason,
      'acta.seq.ended': seq,
      'acta.step.end': json(end),
      'gen_ai.tool.call.result': content && event.detail ? event.detail : undefined,
      'error.type': event.state === 'ok' ? undefined : (event.reason ?? event.state),
    });
    span.status =
      event.state === 'ok'
        ? { code: STATUS.unset }
        : { code: STATUS.error, ...(event.reason && { message: event.reason }) };
    const owner =
      span.parentSpanId === holder?.spanId ? holder : runs.get(turnRun.get(found.turn) ?? '')?.span;
    if (owner) stretch(owner, at);
  };

  const usage = (event: Of<'turn.usage'>, seq: number) => {
    const runId = turnRun.get(event.turn);
    if (!runId) return note(undefined, event, seq);
    const owner = home(runId, event.at);
    const { type: _type, at, ...call } = event;
    const start = busy.get(event.turn) ?? at;
    busy.set(event.turn, at);
    const text = event.response === undefined ? undefined : said.get(event.turn)?.get(event.response);
    const tools = event.response === undefined ? [] : (called.get(event.turn)?.get(event.response) ?? []);
    const asked = person.get(runId);
    const input = content && asked && !asked.used ? asked.text : undefined;
    if (asked) asked.used = true;
    const parts = [
      ...(text ? [{ type: 'text', content: text }] : []),
      ...tools.map((tool) => ({
        type: 'tool_call',
        ...(tool.id && { id: tool.id }),
        name: tool.name,
        ...(tool.input !== undefined && { arguments: tool.input }),
      })),
    ];
    const told = runs.get(runId)?.told;
    const span: Span = {
      traceId,
      spanId: spanIdOf(`call:${event.turn}:${seq}`),
      parentSpanId: owner.spanId,
      name: `chat${event.model ? ` ${event.model}` : ''}`,
      kind: SPAN_KIND.client,
      startTimeUnixNano: earlier(nanos(start), nanos(at)),
      endTimeUnixNano: nanos(at),
      attributes: attributes({
        'gen_ai.operation.name': 'chat',
        'gen_ai.provider.name': event.provider ?? 'unknown',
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
        'gen_ai.prompt.name': told?.name,
        'gen_ai.prompt.version': told?.version,
        'gen_ai.input.messages': input
          ? json([{ role: 'user', parts: [{ type: 'text', content: input }] }])
          : undefined,
        'gen_ai.output.messages':
          content && parts.length > 0
            ? json([{ role: 'assistant', parts, ...(event.finish && { finish_reason: event.finish }) }])
            : undefined,
        'acta.turn.id': event.turn,
        'acta.seq': seq,
        'acta.usage': json(call),
      }),
    };
    spans.push(span);
    stretch(owner, at);
  };

  const text = (event: Of<'turn.text'>, seq: number) => {
    const runId = turnRun.get(event.turn);
    if (event.response !== undefined && !event.partial) {
      const pieces = said.get(event.turn) ?? new Map<number, string>();
      const before = event.mode === 'append' ? (pieces.get(event.response) ?? '') : '';
      pieces.set(event.response, before + event.text);
      said.set(event.turn, pieces);
    }
    if (turnSpeaker.get(event.turn) === 'person' && runId) {
      const before = event.mode === 'append' ? (person.get(runId)?.text ?? '') : '';
      person.set(runId, { text: before + event.text, used: false });
    }
    note(runId, event, seq);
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
      case 'turn.text':
        return text(event, seq);
      case 'turn.started':
        if (!turnRun.has(event.turn.id)) {
          turnRun.set(event.turn.id, event.turn.run);
          turnSpeaker.set(event.turn.id, event.turn.speaker.kind);
          busy.set(event.turn.id, event.at);
        }
        return note(event.turn.run, event, seq);
      case 'turn.activity':
      case 'turn.ended':
        return note(turnRun.get(event.turn), event, seq);
      case 'ask.opened':
        askRun.set(event.ask.id, event.ask.run);
        return note(event.ask.run, event, seq);
      case 'ask.closed':
      case 'ask.deferred':
      case 'ask.resumed':
      case 'ask.reminded':
      case 'ask.relayed':
        return note(askRun.get(event.ask), event, seq);
      case 'doc.set':
        return note(event.doc.run, event, seq);
      case 'run.state': {
        const owner = runs.get(event.run);
        if (owner) {
          owner.state = event.state;
          owner.reason = event.state === 'failed' || event.state === 'stopped' ? event.reason : undefined;
        }
        return note(event.run, event, seq);
      }
      case 'run.activity':
      case 'todo.set':
      case 'checkpoint':
      case 'checkpoint.restored':
      case 'context.compacted':
      case 'limit.reported':
      case 'session.started':
        return note(event.run, event, seq);
      default:
        return note(undefined, event as RunEvent, seq);
    }
  });

  for (const owner of runs.values()) {
    put(owner.span, {
      'acta.run.state': owner.state,
      'error.type': owner.state === 'failed' ? (owner.reason ?? 'failed') : undefined,
    });
    if (owner.state === 'failed')
      owner.span.status = { code: STATUS.error, ...(owner.reason && { message: owner.reason }) };
  }

  return {
    resourceSpans: [
      {
        resource: {
          attributes: attributes({
            'service.name': record.source?.kind ?? 'acta',
            'acta.source': record.source ? json(record.source) : undefined,
            'acta.record.title': content ? record.title : undefined,
          }),
        },
        scopeSpans: [{ scope: { name: '@kurvball/acta' }, spans }],
      },
    ],
  };
}
