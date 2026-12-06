import {
  blocks,
  clipped,
  editedText,
  firstLine,
  MARKDOWN_FILE,
  record,
  refusedIn,
  resultText,
  stepKindOf,
  stepLabelOf,
  SUB_AGENT_TOOLS,
  text,
  type Json,
} from './tools.ts';
import {
  EXIT,
  formatElapsed,
  fileName,
  filesOf,
  INTERRUPTED,
  personText,
  previousOf,
  RESULT_REASONS,
  STOP_REASONS,
  usageOf,
} from './lines.ts';
import type { RunEvent, Source } from '../record/events.ts';
import { scrubJson } from '../scrub/scrub.ts';
import { docFromMarkdown } from '../markdown/markdown.ts';
import { closeAsks, openAsks, type Asking, type Pending } from './asks.ts';
import { systemReader, type Inside } from './system.ts';
import type { Attachment, Doc, Quorum, RunState, Slot, Speaker, StepState, Told } from '../record/model.ts';
import type { Readable } from '../record/reduce.ts';
import { resumeFrom } from './resume.ts';
import { sessionFieldsOf, type SessionOptions } from './session.ts';

export interface ClaudeCodeOptions extends SessionOptions {
  run?: string;
  title?: string;
  person?: string;
  agent?: string;
  started?: string;
  model?: string;
  details?: boolean;
  scrub?: boolean;
  subagents?: Record<string, unknown[]>;
  partial?: boolean;
  told?: Told;
}

export interface Resumable extends ClaudeCodeOptions {
  resume?: Readable;
}

export interface ClaudeCodeReader {
  read(line: unknown, at?: string): RunEvent[];
  readAs(run: string, line: unknown, at?: string): RunEvent[];
  close(run: string): RunEvent[];
  end(at?: string): RunEvent[];
  readonly children: ReadonlyMap<string, string>;
  readonly source: Source;
}

interface Place {
  turn: string | null;
  hasText: boolean;
  speaker: string;
  lead: string;
  responses: Map<string, { index: number; calls: number }>;
  cwd: string;
}

export function readerCore(
  options: Resumable,
  mode: 'transcript' | 'stream' = 'transcript',
): { reader: ClaudeCodeReader; inside: Inside } {
  const agent = options.agent ?? 'Claude';
  const resumed = options.resume ? resumeFrom(options.resume) : null;
  let run = resumed?.run ?? options.run ?? '';
  let at = options.started ?? resumed?.at ?? '1970-01-01T00:00:00.000Z';
  let started = resumed !== null;
  let idle = resumed?.idle ?? false;
  let closing = resumed !== null;
  const childStates = new Map<string, RunState>();
  const background = new Set<string>();
  const unanswered = new Set<string>();
  let count = resumed?.count ?? 0;
  const reported = new Map<string, string>();
  const places = new Map<string, Place>();
  const pending = new Map<string, Pending>();
  const docs = new Map<string, Doc>();
  const children = new Map<string, string>();
  const source: Source = { kind: mode === 'stream' ? 'agent-sdk' : 'claude-code', ...resumed?.source };
  let out: RunEvent[] = [];
  const heard = new Set<string>();
  const refusals = new Map<string, string>();
  const held: { act: () => void; at: string }[] = [];
  const waiting = new Map<string, { act: () => void; at: string }[]>();
  const later = (queued: { act: () => void; at: string }[]) => {
    const now = at;
    for (const each of queued) {
      at = each.at;
      each.act();
    }
    at = now;
  };
  let interrupted = false;

  const emit = (event: RunEvent) => {
    if (event.type === 'ask.opened') unanswered.add(event.ask.id);
    if (event.type === 'ask.closed') unanswered.delete(event.ask);
    if (event.type === 'run.state' && childStates.has(event.run)) childStates.set(event.run, event.state);
    out.push(event);
  };
  const placeOf = (id: string): Place => {
    let place = places.get(id);
    if (!place) {
      place = {
        turn: null,
        hasText: false,
        speaker: agent,
        lead: options.person ?? 'You',
        responses: new Map(),
        cwd: '',
      };
      places.set(id, place);
    }
    return place;
  };
  const start = (line: Json, model?: string) => {
    if (started) return;
    started = true;
    if (!run) run = text(line.sessionId) || text(line.session_id) || 'session';
    const name = options.model ?? model;
    const cwd = text(line.cwd);
    if (cwd) placeOf(run).cwd = cwd;
    emit({
      type: 'run.started',
      at: held[0]?.at ?? at,
      run: {
        id: run,
        title: options.title ?? (mode === 'stream' ? 'Agent SDK session' : 'Claude Code session'),
        ...sessionFieldsOf(options),
        ...(name && { model: name }),
        ...(cwd && { cwd }),
        ...(options.told && { told: options.told }),
      },
    });
    later(held.splice(0));
  };
  const endTurn = (owner: string, state: 'done' | 'stopped' | 'failed', reason?: string) => {
    const place = placeOf(owner);
    if (place.turn === null) return;
    emit({ type: 'turn.ended', at, turn: place.turn, state, ...(reason && { reason }) });
    for (const id of reported.keys()) if (id.startsWith(`${place.turn}:`)) reported.delete(id);
    place.turn = null;
    place.hasText = false;
    place.responses = new Map();
  };
  if (resumed?.cwd) placeOf(run).cwd = resumed.cwd;
  const asking: Asking = {
    emit,
    at: () => at,
    speaker: (owner) => placeOf(owner).speaker,
    by: options.person ?? 'You',
    heard: (step) => heard.has(step),
  };
  const agentTurn = (owner: string, id: string): string => {
    const place = placeOf(owner);
    if (place.turn !== null) return place.turn;
    count += 1;
    place.turn = `${owner}:${id}`;
    emit({
      type: 'turn.started',
      at,
      turn: { id: place.turn, run: owner, speaker: { kind: 'agent', name: place.speaker } },
    });
    return place.turn;
  };

  const toolUse = (
    owner: string,
    turn: string,
    block: Json,
    cwd: string,
    group: string,
    index: number,
    slot: Slot,
  ) => {
    const tool = text(block.name);
    const input = record(block.input) ?? {};
    const step = text(block.id) || `${turn}:tool:${index}`;
    const call = text(block.id);
    const child = SUB_AGENT_TOOLS.has(tool) ? `${owner}/${step}` : undefined;
    const open: Pending = { tool, run: owner, input, asks: [], ...(child && { child }) };
    pending.set(step, open);
    const label = stepLabelOf(tool, input, cwd);
    emit({
      type: 'step.started',
      at,
      turn,
      step: {
        id: step,
        kind: stepKindOf(tool),
        label,
        ...(child && { run: child }),
        tool: { name: tool, ...(call && { call }), ...(options.details && { input }) },
        slot,
      },
    });
    if (child) {
      const reason = firstLine(text(input.description) || text(input.prompt), 80) || 'A sub-agent';
      const quorum: Quorum = input.run_in_background === true ? 'each' : 'all';
      childStates.set(child, 'working');
      if (input.run_in_background === true) background.add(child);
      emit({
        type: 'run.started',
        at,
        run: {
          id: child,
          title: reason,
          parent: owner,
          fork: { reason, step, group },
          join: { into: owner, quorum },
          ...(cwd && { cwd }),
        },
      });
      const place = placeOf(child);
      place.cwd = cwd;
      place.speaker = text(input.subagent_type) || 'Sub-agent';
      place.lead = placeOf(owner).speaker;
    }
    openAsks(asking, open, step, turn);
    later(waiting.get(step) ?? []);
    waiting.delete(step);
  };

  const setDoc = (open: Pending, line: Json) => {
    const path = text(open.input.file_path);
    if (!MARKDOWN_FILE.test(path)) return;
    const markdown = open.tool === 'Write' ? text(open.input.content) : editedText(line, open.input);
    if (markdown === null || (open.tool !== 'Write' && open.tool !== 'Edit' && open.tool !== 'MultiEdit'))
      return;
    const previous = docs.get(path) ?? previousOf(path, line);
    const by = { kind: 'agent' as const, name: placeOf(open.run).speaker };
    const doc: Doc = {
      ...docFromMarkdown(path, markdown, fileName(path), open.tool === 'Write' ? undefined : previous, by),
      run: open.run,
      kind: 'Document',
    };
    docs.set(path, doc);
    emit({ type: 'doc.set', at, doc });
  };

  const ended = (line: Json, content: Json[]) => {
    for (const block of content.filter((part) => part.type === 'tool_result')) {
      const step = text(block.tool_use_id);
      const open = pending.get(step);
      if (!open) continue;
      pending.delete(step);
      const refusal = refusals.get(step);
      const state: StepState =
        refusal !== undefined || refusedIn(line, block)
          ? 'refused'
          : block.is_error === true
            ? 'failed'
            : 'ok';
      const said = resultText(block.content);
      const detail = options.details ? clipped(said) : '';
      const exit = open.tool === 'Bash' && state === 'failed' ? EXIT.exec(said)?.[1] : undefined;
      const files = state === 'ok' ? filesOf(open.tool, open.input, line) : undefined;
      emit({
        type: 'step.ended',
        at,
        step,
        state,
        ...(detail && { detail }),
        ...(refusal && { reason: refusal }),
        ...(exit !== undefined && { exit: Number(exit) }),
        ...(files && { files }),
      });
      closeAsks(asking, open, line, block, state);
      if (state === 'ok') setDoc(open, line);
      if (open.child) {
        const agentId = text(record(line.toolUseResult)?.agentId);
        if (agentId) children.set(open.child, agentId);
        if (!(background.has(open.child) && state === 'ok')) {
          endTurn(open.child, state === 'ok' ? 'done' : 'failed');
          emit({
            type: 'run.state',
            at,
            run: open.child,
            state: state === 'ok' ? 'done' : state === 'refused' ? 'stopped' : 'failed',
          });
        }
      }
    }
  };

  const responseOf = (owner: string, key: string) => {
    const place = placeOf(owner);
    let response = place.responses.get(key);
    if (!response) {
      response = { index: place.responses.size + 1, calls: 0 };
      place.responses.set(key, response);
    }
    return response;
  };

  const assistant = (owner: string, line: Json, message: Json) => {
    const id = text(line.uuid) || text(message.id) || `${count + 1}`;
    const group = `${owner}:${text(message.id) || id}`;
    const cwd = text(line.cwd) || placeOf(owner).cwd;
    const key = text(message.id) || id;
    for (const [index, block] of blocks(message.content).entries()) {
      if (block.type === 'text' && text(block.text).trim() !== '') {
        const turn = agentTurn(owner, id);
        const place = placeOf(owner);
        emit({
          type: 'turn.text',
          at,
          turn,
          text: `${place.hasText ? '\n\n' : ''}${text(block.text)}`,
          mode: 'append',
          response: responseOf(owner, key).index,
        });
        place.hasText = true;
      } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        const turn = agentTurn(owner, id);
        const ms = typeof line.thinkingDurationMs === 'number' ? line.thinkingDurationMs : 0;
        const step = `${turn}:think:${id}:${index}`;
        emit({
          type: 'step.started',
          at,
          turn,
          step: { id: step, kind: 'think', label: ms > 0 ? `Thought for ${formatElapsed(ms)}` : 'Thought' },
        });
        emit({ type: 'step.ended', at, step, state: 'ok' });
      } else if (block.type === 'tool_use') {
        const turn = agentTurn(owner, id);
        const response = responseOf(owner, key);
        response.calls += 1;
        toolUse(owner, turn, block, cwd, group, index, { response: response.index, call: response.calls });
      }
    }
    const place = placeOf(owner);
    const usage = usageOf(message);
    const finish = text(message.stop_reason);
    const call = JSON.stringify([usage, finish, text(message.model)]);
    if (place.turn !== null && (usage || finish) && reported.get(`${place.turn}:${key}`) !== call) {
      reported.set(`${place.turn}:${key}`, call);
      const model = text(message.model);
      emit({
        type: 'turn.usage',
        at,
        turn: place.turn,
        response: responseOf(owner, key).index,
        ...(text(message.id) && { id: text(message.id) }),
        ...(model && { model }),
        provider: 'anthropic',
        ...(finish && { finish }),
        usage: usage ?? {},
      });
      const reason = STOP_REASONS[finish];
      if (reason) endTurn(owner, 'failed', reason);
    }
  };

  const personTurn = (
    owner: string,
    words: string,
    key: string,
    given: Omit<Attachment, 'id'>[],
    from?: Speaker,
  ) => {
    endTurn(owner, 'done');
    count += 1;
    const id = `${owner}:${key || count}`;
    const attachments: Attachment[] = given.map((each, i) => ({
      ...each,
      id: `${id}:${each.kind}:${i + 1}`,
    }));
    const speaker =
      from ??
      (owner === run
        ? { kind: 'person' as const, name: placeOf(owner).lead }
        : { kind: 'agent' as const, name: placeOf(owner).lead });
    emit({ type: 'turn.started', at, turn: { id, run: owner, speaker, attachments } });
    emit({ type: 'turn.text', at, turn: id, text: words, mode: 'replace' });
    emit({ type: 'turn.ended', at, turn: id, state: 'done' });
  };

  const person = (owner: string, line: Json, message: Json) => {
    const { said, images } = personText(message.content);
    if (INTERRUPTED.test(said)) return endTurn(owner, 'stopped');
    if (said === '' && images === 0) return;
    const pictures = Array.from({ length: images }, (_, i) => ({
      name: `Image ${i + 1}`,
      kind: 'image' as const,
    }));
    personTurn(owner, said, text(line.uuid), pictures);
  };

  const streamKeys = new Map<string, string>();
  const partialText = (owner: string, line: Json) => {
    const event = record(line.event);
    if (!event || !started) return;
    if (event.type === 'message_start') streamKeys.set(owner, text(record(event.message)?.id));
    const delta = record(event.delta);
    if (event.type !== 'content_block_delta' || delta?.type !== 'text_delta' || !text(delta.text)) return;
    const turn = agentTurn(owner, streamKeys.get(owner) || `${count + 1}`);
    emit({ type: 'turn.text', at, turn, text: text(delta.text), mode: 'append', partial: true });
  };

  const close = () => {
    if (!closing || !resumed) return;
    closing = false;
    for (const event of resumed.closings(at)) emit(event);
  };

  const wake = () => {
    if (!idle) return;
    idle = false;
    emit({ type: 'run.state', at, run, state: 'working' });
  };

  const inside: Inside = {
    emit,
    at: () => at,
    root: () => run,
    started: () => started,
    owner: (step) => pending.get(step)?.run,
    childOf: (step) => pending.get(step)?.child,
    speaker: (owner) => placeOf(owner).speaker,
    by: options.person ?? 'You',
    details: options.details === true,
    heard,
    refusals,
    endTurn,
    personTurn,
    wake,
    interrupt() {
      interrupted = true;
      endTurn(run, 'stopped', 'interrupted');
    },
    collect(given, act) {
      out = [];
      if (given) at = given;
      close();
      act();
      return options.scrub === false ? out : scrubJson(out);
    },
    onStart: (act) => (started ? act() : void held.push({ act, at })),
    whenStep: (step, act) =>
      pending.has(step) ? act() : void waiting.set(step, [...(waiting.get(step) ?? []), { act, at }]),
    flush(step) {
      later(waiting.get(step) ?? []);
      waiting.delete(step);
    },
  };
  const system = systemReader(inside);

  const streamLine = (line: Json): Json => ({
    ...line,
    ...(line.session_id !== undefined && { sessionId: line.session_id }),
    ...(line.tool_use_result !== undefined && { toolUseResult: line.tool_use_result }),
  });

  const readInto = (owner: string | null, raw: unknown, given?: string): RunEvent[] => {
    out = [];
    const found = record(raw);
    if (!found) return out;
    const line = mode === 'stream' ? streamLine(found) : found;
    if (
      mode === 'stream' &&
      line.type === 'system' &&
      text(line.subtype) === 'init' &&
      text(line.claude_code_version)
    )
      source.version = text(line.claude_code_version);
    if (!source.session && text(line.sessionId)) {
      if (text(line.entrypoint).startsWith('sdk')) source.kind = 'agent-sdk';
      if (text(line.version)) source.version = text(line.version);
      source.session = text(line.sessionId);
    }
    if (typeof line.timestamp === 'string') at = line.timestamp;
    else if (given) at = given;
    close();
    const parentTool = text(line.parent_tool_use_id);
    const inline = parentTool ? pending.get(parentTool)?.child : undefined;
    if (line.isMeta === true || line.isCompactSummary === true) return out;
    if (owner === null && !inline && line.isSidechain === true) return out;
    if (interrupted && owner === null && !inline && line.type === 'assistant') return out;
    const message = record(line.message);
    const results = blocks(message?.content).some((block) => block.type === 'tool_result');
    if (
      mode === 'stream' &&
      line.type === 'user' &&
      !results &&
      ((owner === null && !inline) || line.isSynthetic)
    )
      return out;
    if (owner === null && !inline && (line.type === 'assistant' || line.type === 'user')) wake();
    if (line.type === 'system' && text(line.subtype) === 'init' && started && text(line.cwd))
      placeOf(run).cwd = text(line.cwd);
    if (line.type === 'system' && text(line.subtype) === 'init') start(line, text(line.model) || undefined);
    else if (line.type === 'system' && started) system(line, owner ?? inline ?? run);
    if (line.type === 'stream_event' && options.partial) partialText(owner ?? inline ?? run, line);
    if (line.type === 'assistant' && message) {
      start(line, text(message.model) || undefined);
      assistant(owner ?? inline ?? run, line, message);
    } else if (line.type === 'user' && message) {
      const content = blocks(message.content);
      if (results) {
        ended(line, content);
        const said = personText(content.filter((block) => block.type === 'text')).said;
        if (INTERRUPTED.test(said)) endTurn(owner ?? inline ?? run, 'stopped');
      } else {
        start(line);
        person(owner ?? inline ?? run, line, message);
      }
    } else if (line.type === 'result' && started && owner === null && !idle) {
      const stopped = interrupted;
      interrupted = false;
      const failed = !stopped && (line.is_error === true || text(line.subtype).startsWith('error'));
      const reason = stopped
        ? 'interrupted'
        : failed
          ? (RESULT_REASONS[text(line.subtype)] ?? 'error')
          : undefined;
      const place = placeOf(run);
      if (place.turn !== null && line.structured_output !== undefined && !failed)
        emit({ type: 'turn.ended', at, turn: place.turn, state: 'done', output: line.structured_output });
      if (place.turn !== null && line.structured_output !== undefined && !failed) {
        place.turn = null;
        place.hasText = false;
        place.responses = new Map();
      }
      const state = stopped ? 'stopped' : failed ? 'failed' : 'done';
      endTurn(run, state, reason);
      emit({ type: 'run.state', at, run, state, ...(reason && { reason }) });
      idle = true;
    }
    return out;
  };

  const clean = (events: RunEvent[]): RunEvent[] => (options.scrub === false ? events : scrubJson(events));

  const reader: ClaudeCodeReader = {
    read: (line, given) => clean(readInto(null, line, given)),
    readAs: (owner, line, given) => clean(readInto(owner, line, given)),
    close(owner) {
      out = [];
      endTurn(owner, 'done');
      if (childStates.get(owner) === 'working') emit({ type: 'run.state', at, run: owner, state: 'done' });
      return clean(out);
    },
    end(given) {
      out = [];
      if (given) at = given;
      close();
      if (!started) return out;
      for (const queued of waiting.values()) later(queued);
      waiting.clear();
      for (const [child, state] of childStates) {
        endTurn(child, 'stopped');
        if (state === 'working') emit({ type: 'run.state', at, run: child, state: 'stopped' });
      }
      for (const ask of unanswered) emit({ type: 'ask.closed', at, ask, state: 'withdrawn' });
      if (!idle) {
        endTurn(run, 'done');
        emit({ type: 'run.state', at, run, state: 'done' });
        idle = true;
      }
      return clean(out);
    },
    children,
    get source() {
      return { ...source };
    },
  };
  return { reader, inside };
}

export function claudeCodeReader(options: ClaudeCodeOptions = {}): ClaudeCodeReader {
  return readerCore(options).reader;
}
