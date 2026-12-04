import {
  answersIn,
  blocks,
  clipped,
  editedText,
  firstLine,
  MARKDOWN_FILE,
  originalOf,
  questionsIn,
  record,
  refusedIn,
  resultText,
  stepKindOf,
  stepLabelOf,
  SUB_AGENT_TOOLS,
  text,
  type Json,
} from './tools.ts';
import type { RunEvent, RunRecord, Source } from '../record/events.ts';
import { scrubJson } from '../scrub/scrub.ts';
import { docFromMarkdown } from '../markdown/markdown.ts';
import type { Attachment, Doc, Quorum, RunState, Slot, StepFile, StepState, Usage } from '../record/model.ts';

const SECOND = 1000;

function formatElapsed(ms: number): string {
  const whole = Math.max(0, Math.floor(ms / SECOND));
  if (whole < 60) return `${whole}s`;
  if (whole < 3600) return `${Math.floor(whole / 60)}m ${whole % 60}s`;
  return `${Math.floor(whole / 3600)}h ${Math.floor((whole % 3600) / 60)}m`;
}

export interface ClaudeCodeOptions {
  run?: string;
  title?: string;
  person?: string;
  agent?: string;
  started?: string;
  model?: string;
  details?: boolean;
  scrub?: boolean;
  subagents?: Record<string, unknown[]>;
}

export interface ClaudeCodeReader {
  read(line: unknown, at?: string): RunEvent[];
  readAs(run: string, line: unknown, at?: string): RunEvent[];
  close(run: string): RunEvent[];
  end(at?: string): RunEvent[];
  readonly children: ReadonlyMap<string, string>;
  readonly source: Source;
}

interface Pending {
  tool: string;
  run: string;
  input: Json;
  child?: string;
  asks: string[];
}

interface Place {
  turn: string | null;
  hasText: boolean;
  speaker: string;
  lead: string;
  responses: Map<string, { index: number; calls: number }>;
  cwd: string;
}

const EXIT = /^Exit code (\d+)/;
const RESULT_REASONS: Record<string, string> = {
  error_max_turns: 'max-turns',
  error_max_budget_usd: 'budget',
  error_during_execution: 'error',
};
const STOP_REASONS: Record<string, string> = { refusal: 'refusal' };

function usageOf(message: Json): Usage | null {
  const raw = record(message.usage);
  if (!raw) return null;
  const count = (key: string): number | undefined =>
    typeof raw[key] === 'number' ? (raw[key] as number) : undefined;
  const base = count('input_tokens');
  const read = count('cache_read_input_tokens');
  const write = count('cache_creation_input_tokens');
  const output = count('output_tokens');
  const usage: Usage = {};
  if (base !== undefined || read !== undefined || write !== undefined)
    usage.input = (base ?? 0) + (read ?? 0) + (write ?? 0);
  if (output !== undefined) usage.output = output;
  if (read !== undefined) usage.cacheRead = read;
  if (write !== undefined) usage.cacheWrite = write;
  return usage;
}

function filesOf(tool: string, input: Json, line: Json): StepFile[] | undefined {
  const path = text(input.file_path) || text(input.notebook_path);
  if (!path || !['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return undefined;
  const result = record(line.toolUseResult);
  const hunks = Array.isArray(result?.structuredPatch) ? (result.structuredPatch as unknown[]) : [];
  let added = 0;
  let removed = 0;
  for (const hunk of hunks)
    for (const row of (record(hunk)?.lines as unknown[] | undefined) ?? []) {
      if (typeof row !== 'string') continue;
      if (row.startsWith('+')) added += 1;
      else if (row.startsWith('-')) removed += 1;
    }
  const created = tool === 'Write' && text(result?.type) === 'create';
  if (created && hunks.length === 0) added = text(input.content).split('\n').length;
  return [
    {
      path,
      change: created ? 'added' : 'changed',
      ...((hunks.length > 0 || created) && { added, removed }),
    },
  ];
}

const INTERRUPTED = /^\[Request interrupted by user/;
const WRAPPER =
  /<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr)>[\s\S]*?<\/\1>/g;

function personText(content: unknown): { said: string; images: number } {
  if (typeof content === 'string') return { said: content.replace(WRAPPER, '').trim(), images: 0 };
  const parts = blocks(content);
  const said = parts
    .filter((block) => block.type === 'text')
    .map((block) => text(block.text))
    .join('\n\n')
    .replace(WRAPPER, '')
    .trim();
  return { said, images: parts.filter((block) => block.type === 'image').length };
}

const fileName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

function previousOf(path: string, line: Json): Doc | undefined {
  const original = originalOf(line);
  return original === null ? undefined : docFromMarkdown(path, original, fileName(path));
}

export function claudeCodeReader(options: ClaudeCodeOptions = {}): ClaudeCodeReader {
  const agent = options.agent ?? 'Claude';
  let run = options.run ?? '';
  let at = options.started ?? '1970-01-01T00:00:00.000Z';
  let started = false;
  let idle = false;
  const childStates = new Map<string, RunState>();
  const background = new Set<string>();
  const openAsks = new Set<string>();
  let count = 0;
  const places = new Map<string, Place>();
  const pending = new Map<string, Pending>();
  const docs = new Map<string, Doc>();
  const children = new Map<string, string>();
  const source: Source = { kind: 'claude-code' };
  let out: RunEvent[] = [];

  const emit = (event: RunEvent) => {
    if (event.type === 'ask.opened') openAsks.add(event.ask.id);
    if (event.type === 'ask.closed') openAsks.delete(event.ask);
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
      at,
      run: {
        id: run,
        title: options.title ?? 'Claude Code session',
        ...(name && { model: name }),
        ...(cwd && { cwd }),
      },
    });
  };
  const endTurn = (owner: string, state: 'done' | 'stopped' | 'failed', reason?: string) => {
    const place = placeOf(owner);
    if (place.turn === null) return;
    emit({ type: 'turn.ended', at, turn: place.turn, state, ...(reason && { reason }) });
    place.turn = null;
    place.hasText = false;
    place.responses = new Map();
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
    if (tool === 'AskUserQuestion') {
      for (const [i, question] of questionsIn(input).entries()) {
        const id = `${step}:${i + 1}`;
        open.asks.push(id);
        emit({
          type: 'ask.opened',
          at,
          ask: {
            id,
            run: owner,
            step,
            from: placeOf(owner).speaker,
            says: question.says,
            choices: question.choices,
            other: true,
            waiting: 'blocked',
          },
        });
      }
    }
    if (tool === 'ExitPlanMode') {
      const id = `${step}:approve`;
      open.asks.push(id);
      const choices = [
        { id: 'approve', label: 'Approve', intent: 'approve' as const },
        { id: 'decline', label: 'Keep refining', intent: 'decline' as const },
      ];
      emit({
        type: 'ask.opened',
        at,
        ask: {
          id,
          run: owner,
          step,
          from: placeOf(owner).speaker,
          says: 'Approve this approach?',
          choices,
          waiting: 'blocked',
        },
      });
      const approach = text(input.plan);
      if (approach)
        emit({
          type: 'doc.set',
          at,
          doc: { ...docFromMarkdown(`${step}:approach`, approach, 'Approach'), run: owner, kind: 'Approach' },
        });
    }
  };

  const closeAsks = (open: Pending, line: Json, block: Json, state: StepState) => {
    const by = options.person ?? 'You';
    if (open.tool === 'AskUserQuestion') {
      const answers = answersIn(line, block);
      const questions = questionsIn(open.input);
      open.asks.forEach((id, i) => {
        const question = questions[i];
        const said = question ? answers[question.says] : undefined;
        if (state !== 'ok' || said === undefined)
          return emit({ type: 'ask.closed', at, ask: id, state: 'withdrawn' });
        const choice = question?.choices.find((option) => option.label === said);
        emit({
          type: 'ask.closed',
          at,
          ask: id,
          state: 'answered',
          answer: choice ? { choice: choice.id, by } : { text: said, by },
        });
      });
    } else if (open.tool === 'ExitPlanMode') {
      const answer = state === 'ok' ? 'approve' : 'decline';
      for (const id of open.asks) {
        if (state === 'failed') emit({ type: 'ask.closed', at, ask: id, state: 'withdrawn' });
        else emit({ type: 'ask.closed', at, ask: id, state: 'answered', answer: { choice: answer, by } });
      }
    } else if (state === 'refused') {
      const id = `${text(block.tool_use_id)}:permission`;
      const label = stepLabelOf(open.tool, open.input);
      const choices = [
        { id: 'allow', label: 'Allow', intent: 'approve' as const },
        { id: 'deny', label: 'Deny', intent: 'decline' as const },
      ];
      emit({
        type: 'ask.opened',
        at,
        ask: {
          id,
          run: open.run,
          step: text(block.tool_use_id),
          from: placeOf(open.run).speaker,
          says: `Allow this? ${label}`,
          choices,
          waiting: 'blocked',
        },
      });
      emit({ type: 'ask.closed', at, ask: id, state: 'answered', answer: { choice: 'deny', by } });
    }
  };

  const setDoc = (open: Pending, line: Json) => {
    const path = text(open.input.file_path);
    if (!MARKDOWN_FILE.test(path)) return;
    const markdown = open.tool === 'Write' ? text(open.input.content) : editedText(line, open.input);
    if (markdown === null || (open.tool !== 'Write' && open.tool !== 'Edit' && open.tool !== 'MultiEdit'))
      return;
    const previous = docs.get(path) ?? previousOf(path, line);
    const doc: Doc = {
      ...docFromMarkdown(path, markdown, fileName(path), open.tool === 'Write' ? undefined : previous),
      run: open.run,
      kind: 'Document',
    };
    docs.set(path, doc);
    emit({ type: 'doc.set', at, doc });
  };

  const results = (line: Json, content: Json[]) => {
    for (const block of content.filter((part) => part.type === 'tool_result')) {
      const step = text(block.tool_use_id);
      const open = pending.get(step);
      if (!open) continue;
      pending.delete(step);
      const state: StepState = refusedIn(line, block) ? 'refused' : block.is_error === true ? 'failed' : 'ok';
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
        ...(exit !== undefined && { exit: Number(exit) }),
        ...(files && { files }),
      });
      closeAsks(open, line, block, state);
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
    if (place.turn !== null && (usage || finish)) {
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

  const person = (owner: string, line: Json, message: Json) => {
    const { said, images } = personText(message.content);
    if (INTERRUPTED.test(said)) return endTurn(owner, 'stopped');
    if (said === '' && images === 0) return;
    endTurn(owner, 'done');
    count += 1;
    const id = `${owner}:${text(line.uuid) || count}`;
    const attachments: Attachment[] = Array.from({ length: images }, (_, i) => ({
      id: `${id}:image:${i + 1}`,
      name: `Image ${i + 1}`,
      kind: 'image',
    }));
    const speaker =
      owner === run
        ? { kind: 'person' as const, name: placeOf(owner).lead }
        : { kind: 'agent' as const, name: placeOf(owner).lead };
    emit({ type: 'turn.started', at, turn: { id, run: owner, speaker, attachments } });
    emit({ type: 'turn.text', at, turn: id, text: said, mode: 'replace' });
    emit({ type: 'turn.ended', at, turn: id, state: 'done' });
  };

  const readInto = (owner: string | null, raw: unknown, given?: string): RunEvent[] => {
    out = [];
    const line = record(raw);
    if (!line) return out;
    if (!source.session && text(line.sessionId)) {
      if (text(line.entrypoint).startsWith('sdk')) source.kind = 'agent-sdk';
      if (text(line.version)) source.version = text(line.version);
      source.session = text(line.sessionId);
    }
    if (typeof line.timestamp === 'string') at = line.timestamp;
    else if (given) at = given;
    const parentTool = text(line.parent_tool_use_id);
    const inline = parentTool ? pending.get(parentTool)?.child : undefined;
    if (line.isMeta === true || line.isCompactSummary === true) return out;
    if (owner === null && !inline && line.isSidechain === true) return out;
    const message = record(line.message);
    if (idle && owner === null && !inline && (line.type === 'assistant' || line.type === 'user')) {
      idle = false;
      emit({ type: 'run.state', at, run, state: 'working' });
    }
    if (line.type === 'system' && text(line.subtype) === 'init') start(line, text(line.model) || undefined);
    if (line.type === 'assistant' && message) {
      start(line, text(message.model) || undefined);
      assistant(owner ?? inline ?? run, line, message);
    } else if (line.type === 'user' && message) {
      const content = blocks(message.content);
      if (content.some((block) => block.type === 'tool_result')) {
        results(line, content);
        const said = personText(content.filter((block) => block.type === 'text')).said;
        if (INTERRUPTED.test(said)) endTurn(owner ?? inline ?? run, 'stopped');
      } else {
        start(line);
        person(owner ?? inline ?? run, line, message);
      }
    } else if (line.type === 'result' && started && owner === null && !idle) {
      const failed = line.is_error === true || text(line.subtype).startsWith('error');
      const reason = failed ? (RESULT_REASONS[text(line.subtype)] ?? 'error') : undefined;
      const place = placeOf(run);
      if (place.turn !== null && line.structured_output !== undefined && !failed)
        emit({ type: 'turn.ended', at, turn: place.turn, state: 'done', output: line.structured_output });
      if (place.turn !== null && line.structured_output !== undefined && !failed) {
        place.turn = null;
        place.hasText = false;
        place.responses = new Map();
      }
      endTurn(run, failed ? 'failed' : 'done', reason);
      emit({ type: 'run.state', at, run, state: failed ? 'failed' : 'done', ...(reason && { reason }) });
      idle = true;
    }
    return out;
  };

  const clean = (events: RunEvent[]): RunEvent[] => (options.scrub === false ? events : scrubJson(events));

  return {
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
      if (!started) return out;
      for (const [child, state] of childStates) {
        endTurn(child, 'stopped');
        if (state === 'working') emit({ type: 'run.state', at, run: child, state: 'stopped' });
      }
      for (const ask of openAsks) emit({ type: 'ask.closed', at, ask, state: 'withdrawn' });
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
}

const timeOf = (event: RunEvent): number => Date.parse(event.at);

function firstModel(lines: unknown[]): string | undefined {
  for (const line of lines) {
    const message = record(record(line)?.message);
    if (record(line)?.type === 'assistant' && text(message?.model)) return text(message?.model);
  }
  return undefined;
}

function lastTitle(lines: unknown[]): string | undefined {
  const all = lines.map((line) => record(line));
  const custom = all.findLast((line) => line?.type === 'custom-title' && text(line.customTitle));
  if (custom) return text(custom.customTitle);
  const named = all.findLast((line) => line?.type === 'ai-title' && text(line.aiTitle));
  return named ? text(named.aiTitle) : undefined;
}

export function fromClaudeCode(lines: unknown[], options: ClaudeCodeOptions = {}): RunRecord {
  const model = options.model ?? firstModel(lines);
  const title = options.title ?? lastTitle(lines);
  const reader = claudeCodeReader({
    ...options,
    scrub: false,
    ...(model && { model }),
    ...(title && { title }),
  });
  const events = lines.flatMap((line) => reader.read(line));
  const last = lines.map((line) => text(record(line)?.timestamp)).findLast((time) => time !== '');
  for (const [child, agentId] of reader.children) {
    const own = options.subagents?.[agentId] ?? [];
    for (const line of own) events.push(...reader.readAs(child, line));
    if (own.length > 0) events.push(...reader.close(child));
  }
  events.push(...reader.end(last));
  const ordered = events
    .map((event, order) => ({ event, order }))
    .sort((a, b) => timeOf(a.event) - timeOf(b.event) || a.order - b.order)
    .map(({ event }) => event);
  const made: RunRecord = { version: 1, source: reader.source, ...(title && { title }), events: ordered };
  return options.scrub === false ? made : scrubJson(made);
}
