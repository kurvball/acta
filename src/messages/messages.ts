import { usageOf } from '../claude-code/lines.ts';
import { blocks, clipped, record, resultText, text, type Json } from '../claude-code/tools.ts';
import type { RunEvent, RunRecord, Source } from '../record/events.ts';
import type { Attachment, Choice, Told } from '../record/model.ts';
import { scrubJson } from '../scrub/scrub.ts';
import { sessionFieldsOf, type SessionOptions } from '../claude-code/session.ts';

export interface CalledTool {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface AskShape {
  kind?: string;
  says: string;
  choices?: Choice[];
  other?: boolean;
}

export interface MessagesOptions extends SessionOptions {
  run?: string;
  title?: string;
  person?: string;
  agent?: string;
  model?: string;
  details?: boolean;
  scrub?: boolean;
  partial?: boolean;
  told?: Told;
  askOf?(call: CalledTool): AskShape | null | undefined;
  agentOf?(call: CalledTool): { title?: string } | null | undefined;
}

export interface Exchange {
  request: { messages: unknown[] };
  response: unknown;
  sent?: string;
  at?: string;
}

export interface MessagesReader {
  request(params: { messages: unknown[] }, at?: string): RunEvent[];
  response(message: unknown, at?: string): RunEvent[];
  stream(event: unknown, at?: string): RunEvent[];
  end(at?: string): RunEvent[];
  readonly source: Source;
}

const ENDINGS: Record<string, { state: 'done' | 'failed'; reason?: string } | null> = {
  end_turn: { state: 'done' },
  stop_sequence: { state: 'done' },
  max_tokens: { state: 'failed', reason: 'max-tokens' },
  model_context_window_exceeded: { state: 'failed', reason: 'max-tokens' },
  refusal: { state: 'failed', reason: 'refusal' },
  tool_use: null,
  pause_turn: null,
};

const SERVER_RESULT = /_tool_result$/;
const TOOL_USES = new Set(['tool_use', 'server_tool_use', 'mcp_tool_use']);

function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'cache_control')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, inner]) => [key, plain(inner)]),
  );
}

function keyOf(message: Json | null): string {
  if (message?.role !== 'user') return text(message?.role);
  const content =
    typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
  return JSON.stringify(plain(content ?? null));
}

function parsed(json: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return {};
  }
}

interface Open {
  run: string;
  ask?: string;
  child?: string;
}

export function messagesReader(options: MessagesOptions = {}): MessagesReader {
  const run = options.run ?? 'conversation';
  const source: Source = { kind: 'messages' };
  let at = '1970-01-01T00:00:00.000Z';
  let out: RunEvent[] = [];
  let started = false;
  let idle = false;
  let history: string[] = [];
  let turns = 0;
  let turn: string | null = null;
  let responses = 0;
  let streamed: Json | null = null;
  const open = new Map<string, Open>();
  const emit = (event: RunEvent) => void out.push(event);

  const start = (model?: string) => {
    if (started) return;
    started = true;
    const name = options.model ?? model;
    emit({
      type: 'run.started',
      at,
      run: {
        id: run,
        title: options.title ?? 'Messages API conversation',
        ...sessionFieldsOf(options),
        ...(name && { model: name }),
        ...(options.told && { told: options.told }),
      },
    });
  };
  const wake = () => {
    if (!idle) return;
    idle = false;
    emit({ type: 'run.state', at, run, state: 'working' });
  };
  const endTurn = (state: 'done' | 'failed' | 'stopped', reason?: string) => {
    if (turn === null) return;
    emit({ type: 'turn.ended', at, turn, state, ...(reason && { reason }) });
    turn = null;
    responses = 0;
  };
  const agentTurn = (): string => {
    if (turn !== null) return turn;
    turns += 1;
    turn = `${run}:t${turns}`;
    emit({
      type: 'turn.started',
      at,
      turn: { id: turn, run, speaker: { kind: 'agent', name: options.agent ?? 'Claude' } },
    });
    return turn;
  };

  const said = (content: unknown, beside = false) => {
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : blocks(content);
    const words = parts
      .filter((part) => part.type === 'text')
      .map((part) => text(part.text))
      .join('\n\n')
      .trim();
    const files = parts.filter((part) => part.type === 'image' || part.type === 'document');
    if (words === '' && files.length === 0) return;
    if (!beside) endTurn('done');
    turns += 1;
    const id = `${run}:t${turns}`;
    const attachments: Attachment[] = files.map((part, i) => ({
      id: `${id}:file:${i + 1}`,
      name: text(part.title) || `${part.type === 'image' ? 'Image' : 'Document'} ${i + 1}`,
      kind: part.type === 'image' ? 'image' : 'file',
    }));
    emit({
      type: 'turn.started',
      at,
      turn: { id, run, speaker: { kind: 'person', name: options.person ?? 'You' }, attachments },
    });
    emit({ type: 'turn.text', at, turn: id, text: words, mode: 'replace' });
    emit({ type: 'turn.ended', at, turn: id, state: 'done' });
  };

  const finish = (step: string, block: Json) => {
    const found = open.get(step);
    if (!found) return;
    open.delete(step);
    const failed = block.is_error === true || record(block.content)?.type === 'error';
    const words = resultText(block.content);
    emit({
      type: 'step.ended',
      at,
      step,
      state: failed ? 'failed' : 'ok',
      ...(options.details && words && { detail: clipped(words) }),
    });
    if (found.ask)
      emit(
        failed
          ? { type: 'ask.closed', at, ask: found.ask, state: 'withdrawn' }
          : {
              type: 'ask.closed',
              at,
              ask: found.ask,
              state: 'answered',
              answer: { text: words, by: options.person ?? 'You' },
            },
      );
    if (found.child) {
      emit({ type: 'turn.ended', at, turn: `${found.child}:t1`, state: failed ? 'failed' : 'done' });
      emit({ type: 'run.state', at, run: found.child, state: failed ? 'failed' : 'done' });
    }
  };

  const toolStep = (current: string, block: Json, slot: { response: number; call: number }) => {
    const call: CalledTool = { id: text(block.id), name: text(block.name), input: record(block.input) ?? {} };
    const server = block.type !== 'tool_use';
    const ask = server ? null : options.askOf?.(call);
    const agent = server || ask ? null : options.agentOf?.(call);
    const child = agent ? `${run}/${call.id}` : undefined;
    open.set(call.id, { run, ...(ask && { ask: `${call.id}:ask` }), ...(child && { child }) });
    emit({
      type: 'step.started',
      at,
      turn: current,
      step: {
        id: call.id,
        kind: server && call.name.startsWith('web') ? 'web' : 'tool',
        label: text(block.server_name) ? `${text(block.server_name)}: ${call.name}` : call.name,
        ...(child && { run: child }),
        tool: { name: call.name, call: call.id, ...(options.details && { input: call.input }) },
        slot,
      },
    });
    if (ask)
      emit({
        type: 'ask.opened',
        at,
        ask: {
          id: `${call.id}:ask`,
          run,
          step: call.id,
          from: options.agent ?? 'Claude',
          says: ask.says,
          choices: ask.choices ?? [],
          other: ask.other ?? true,
          waiting: 'blocked',
          kind: ask.kind ?? 'question',
        },
      });
    if (child) {
      const title = agent?.title || call.name;
      emit({
        type: 'run.started',
        at,
        run: {
          id: child,
          title,
          parent: run,
          fork: { reason: title, step: call.id },
          join: { into: run, quorum: 'all' },
        },
      });
      emit({
        type: 'turn.started',
        at,
        turn: { id: `${child}:t1`, run: child, speaker: { kind: 'agent', name: title } },
      });
    }
  };

  const respond = (message: Json) => {
    start(text(message.model) || undefined);
    wake();
    const current = agentTurn();
    responses += 1;
    const response = responses;
    let calls = 0;
    let wrote = false;
    for (const [index, block] of blocks(message.content).entries()) {
      if (block.type === 'text' && text(block.text).trim() !== '') {
        emit({
          type: 'turn.text',
          at,
          turn: current,
          text: `${wrote ? '\n\n' : ''}${text(block.text)}`,
          mode: 'append',
          response,
        });
        wrote = true;
      } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        const step = `${current}:think:${response}:${index}`;
        emit({
          type: 'step.started',
          at,
          turn: current,
          step: { id: step, kind: 'think', label: 'Thought' },
        });
        emit({ type: 'step.ended', at, step, state: 'ok' });
      } else if (TOOL_USES.has(text(block.type))) {
        calls += 1;
        toolStep(current, block, { response, call: calls });
      } else if (SERVER_RESULT.test(text(block.type))) finish(text(block.tool_use_id), block);
    }
    const stop = text(message.stop_reason);
    const model = text(message.model);
    emit({
      type: 'turn.usage',
      at,
      turn: current,
      response,
      ...(text(message.id) && { id: text(message.id) }),
      ...(model && { model }),
      provider: 'anthropic',
      ...(stop && { finish: stop }),
      usage: usageOf(message) ?? {},
    });
    history.push('assistant');
    const ending = stop in ENDINGS ? ENDINGS[stop] : { state: 'done' as const };
    if (!ending) return;
    endTurn(ending.state, ending.reason);
    emit({ type: 'run.state', at, run, state: 'done' });
    idle = true;
  };

  const request = (params: { messages: unknown[] }) => {
    const messages = Array.isArray(params.messages) ? params.messages.map(record) : [];
    const keys = messages.map(keyOf);
    let same = 0;
    while (same < keys.length && same < history.length && keys[same] === history[same]) same += 1;
    history = keys;
    for (const message of messages.slice(same)) {
      if (!message || message.role !== 'user') continue;
      start();
      const parts = blocks(message.content);
      for (const block of parts.filter((part) => part.type === 'tool_result'))
        finish(text(block.tool_use_id), block);
      const rest =
        typeof message.content === 'string'
          ? message.content
          : parts.filter((part) => part.type !== 'tool_result');
      if (typeof rest === 'string' || rest.length > 0) {
        wake();
        said(
          rest,
          parts.some((part) => part.type === 'tool_result'),
        );
      }
    }
  };

  const stream = (event: Json) => {
    if (event.type === 'error') {
      streamed = null;
      endTurn('failed', 'error');
      emit({ type: 'run.state', at, run, state: 'failed', reason: 'error' });
      idle = true;
      return;
    }
    if (event.type === 'message_start') streamed = { ...record(event.message), content: [] };
    if (!streamed) return;
    const content = streamed.content as Json[];
    if (event.type === 'content_block_start')
      content[Number(event.index)] = { ...record(event.content_block), json: '' };
    else if (event.type === 'content_block_delta') {
      const block = content[Number(event.index)];
      const delta = record(event.delta) ?? {};
      if (!block) return;
      if (delta.type === 'text_delta') {
        block.text = text(block.text) + text(delta.text);
        if (options.partial) {
          start(text(streamed.model) || undefined);
          wake();
          emit({
            type: 'turn.text',
            at,
            turn: agentTurn(),
            text: text(delta.text),
            mode: 'append',
            partial: true,
          });
        }
      } else if (delta.type === 'thinking_delta')
        block.thinking = text(block.thinking) + text(delta.thinking);
      else if (delta.type === 'input_json_delta') block.json = text(block.json) + text(delta.partial_json);
    } else if (event.type === 'content_block_stop') {
      const block = content[Number(event.index)];
      if (block && text(block.json)) block.input = parsed(text(block.json));
    } else if (event.type === 'message_delta') {
      const delta = record(event.delta) ?? {};
      if (delta.stop_reason !== undefined) streamed.stop_reason = delta.stop_reason;
      streamed.usage = { ...record(streamed.usage), ...record(event.usage) };
    } else if (event.type === 'message_stop') {
      const done = streamed;
      streamed = null;
      respond(done);
    }
  };

  const clean = (events: RunEvent[]): RunEvent[] => (options.scrub === false ? events : scrubJson(events));
  const collect = (given: string | undefined, act: () => void): RunEvent[] => {
    out = [];
    if (given) at = given;
    act();
    return clean(out);
  };

  return {
    request: (params, given) => collect(given, () => request(params)),
    response: (message, given) => collect(given, () => respond(record(message) ?? {})),
    stream: (event, given) => collect(given, () => stream(record(event) ?? {})),
    end: (given) =>
      collect(given, () => {
        if (!started) return;
        for (const found of open.values()) {
          if (found.ask) emit({ type: 'ask.closed', at, ask: found.ask, state: 'withdrawn' });
          if (found.child) emit({ type: 'run.state', at, run: found.child, state: 'stopped' });
        }
        open.clear();
        endTurn(streamed ? 'stopped' : 'done');
        streamed = null;
        if (!idle) emit({ type: 'run.state', at, run, state: 'done' });
        idle = true;
      }),
    get source() {
      return { ...source };
    },
  };
}

export function fromMessages(exchanges: Exchange[], options: MessagesOptions = {}): RunRecord {
  const reader = messagesReader({ ...options, scrub: false });
  const events = exchanges.flatMap((exchange) => [
    ...reader.request(exchange.request, exchange.sent ?? exchange.at),
    ...reader.response(exchange.response, exchange.at),
  ]);
  events.push(...reader.end(exchanges.at(-1)?.at));
  const made: RunRecord = {
    version: 1,
    source: reader.source,
    ...(options.title && { title: options.title }),
    events,
  };
  return options.scrub === false ? made : scrubJson(made);
}
