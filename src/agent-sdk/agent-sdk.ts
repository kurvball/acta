import { readerCore, type Resumable } from '../claude-code/claude-code.ts';
import { wordOf } from '../claude-code/system.ts';
import { record, stepLabelOf, text, type Json } from '../claude-code/tools.ts';
import type { RunEvent, Source } from '../record/events.ts';
import { replay } from '../record/reduce.ts';
import { isTime } from '../record/time.ts';
import type { AttachmentKind, Speaker } from '../record/model.ts';

export type AgentSdkOptions = Omit<Resumable, 'subagents'>;

export interface PermissionRequest {
  id: string;
  tool: string;
  toolUseID: string;
  agentID?: string;
  input?: Record<string, unknown>;
  title?: string;
  decisionReason?: string;
  blockedPath?: string;
  suggestions?: unknown[];
  defaultToNo?: boolean;
  suppressAlwaysAllowRule?: boolean;
}

export interface InputRequest {
  kind: 'input';
  id: string;
  message: string;
  serverName?: string;
  title?: string;
  mode?: 'form' | 'url';
  url?: string;
}

export interface PermissionAnswer {
  behavior: 'allow' | 'deny';
  message?: string;
  interrupt?: boolean;
  updatedInput?: Record<string, unknown>;
  updatedPermissions?: unknown[];
}

export interface InputAnswer {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, unknown>;
}

export interface Attached {
  name: string;
  kind: AttachmentKind;
}

export interface PromptOptions {
  attachments?: Attached[];
  at?: string;
  speaker?: Speaker;
}

export interface AskedOptions {
  at?: string;
  for?: Speaker;
  consequence?: string;
  goesAhead?: string;
}

export interface AnsweredOptions {
  at?: string;
  speaker?: Speaker;
  reason?: string;
}

export interface HandledOptions {
  at?: string;
  to?: Speaker;
  by?: Speaker;
}

export interface FreshOptions {
  at?: string;
  session?: string;
  notes?: string;
}

export interface AgentSdkReader {
  read(message: unknown, at?: string): RunEvent[];
  prompt(text: string, attachments?: Attached[] | PromptOptions, at?: string): RunEvent[];
  asked(request: PermissionRequest | InputRequest, at?: string | AskedOptions): RunEvent[];
  answered(id: string, answer: PermissionAnswer | InputAnswer, at?: string | AnsweredOptions): RunEvent[];
  withdrawn(id: string, reason?: string, at?: string): RunEvent[];
  deferred(id: string, until?: string, at?: string): RunEvent[];
  resumed(id: string, at?: string): RunEvent[];
  reminded(id: string, options?: HandledOptions): RunEvent[];
  relayed(id: string, to: Speaker, options?: Omit<HandledOptions, 'to'>): RunEvent[];
  fresh(options?: FreshOptions): RunEvent[];
  checkpoint(id: string, files?: string[], at?: string): RunEvent[];
  restored(id: string, at?: string): RunEvent[];
  interrupted(at?: string): RunEvent[];
  end(at?: string): RunEvent[];
  readonly source: Source;
}

const LIMIT_STATUS = new Map([
  ['allowed', 'allowed'],
  ['allowed_warning', 'warning'],
  ['rejected', 'rejected'],
]);
const SPELLED = /^[a-z][a-z0-9_.-]*$/;
const spelled = (value: unknown): string | undefined =>
  typeof value === 'string' && SPELLED.test(value) ? value : undefined;
const amount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

function resetsOf(value: unknown): string | undefined {
  const seconds = amount(value);
  if (seconds === undefined) return undefined;
  const time = new Date(seconds < 1e12 ? seconds * 1000 : seconds);
  return Number.isNaN(time.getTime()) ? undefined : time.toISOString();
}

function limitOf(info: Json) {
  const status = text(info.status);
  const utilization = amount(info.utilization);
  const resets = resetsOf(info.resetsAt);
  const threshold = amount(info.surpassedThreshold);
  const word = LIMIT_STATUS.get(status) ?? spelled(status);
  return {
    window: spelled(info.rateLimitType) ?? 'unknown',
    ...(utilization !== undefined && { utilization }),
    ...(resets && { resets }),
    ...(word && { status: word }),
    ...(threshold !== undefined && { threshold }),
  };
}

const optionsOf = <T extends { at?: string }>(given: string | T | undefined): T =>
  (typeof given === 'string' ? { at: given } : (given ?? {})) as T;

const ASKED_BY_THEIR_CALL = new Set(['AskUserQuestion', 'ExitPlanMode']);

export function agentSdkReader(options: AgentSdkOptions = {}): AgentSdkReader {
  const { reader, inside } = readerCore(options, 'stream');
  const steps = new Map<string, string>();
  const decide = [
    { id: 'allow', label: 'Allow', intent: 'approve' as const },
    { id: 'deny', label: 'Deny', intent: 'decline' as const },
  ];
  const remember = { id: 'always', label: 'Always allow', intent: 'approve' as const };
  const fill = [
    { id: 'accept', label: 'Accept', intent: 'approve' as const },
    { id: 'decline', label: 'Decline', intent: 'decline' as const },
  ];

  const needOf = (given: AskedOptions) => ({
    ...(given.for && { for: given.for }),
    ...(given.consequence && { consequence: given.consequence }),
    ...(isTime(given.goesAhead) && { goesAhead: given.goesAhead }),
  });

  const askFor = (request: PermissionRequest | InputRequest, need: AskedOptions) => {
    const at = inside.at();
    if ('kind' in request) {
      const root = inside.root();
      inside.emit({
        type: 'ask.opened',
        at,
        ask: {
          id: request.id,
          run: root,
          from: request.serverName ?? inside.speaker(root),
          says:
            request.mode === 'url' && request.url ? `${request.message}\n${request.url}` : request.message,
          choices: fill,
          waiting: 'blocked',
          kind: 'input',
          ...(request.title && { title: request.title }),
          ...needOf(need),
        },
      });
      return;
    }
    if (ASKED_BY_THEIR_CALL.has(request.tool)) return;
    const step = request.toolUseID;
    inside.heard.add(step);
    steps.set(request.id, step);
    inside.whenStep(step, () => permission(request, need));
  };

  const permission = (request: PermissionRequest, need: AskedOptions) => {
    const step = request.toolUseID;
    const run = inside.owner(step) ?? inside.root();
    const input = request.input ?? {};
    const always = request.suppressAlwaysAllowRule !== true && (request.suggestions ?? []).length > 0;
    inside.emit({
      type: 'ask.opened',
      at: inside.at(),
      ask: {
        id: request.id,
        run,
        step,
        from: inside.speaker(run),
        says: request.title ?? `Allow this? ${stepLabelOf(request.tool, input)}`,
        choices: always ? [decide[0]!, remember, decide[1]!] : decide,
        waiting: 'blocked',
        kind: 'permission',
        tool: request.tool,
        ...(request.title && { title: request.title }),
        ...(request.decisionReason && { why: request.decisionReason }),
        ...(request.blockedPath && { path: request.blockedPath }),
        ...(request.suggestions && request.suggestions.length > 0 && { suggestions: request.suggestions }),
        ...(request.defaultToNo && { confirm: 'explicit' as const }),
        ...(request.suppressAlwaysAllowRule && { remember: false }),
        ...(inside.details && { input }),
        ...needOf(need),
      },
    });
  };

  const handle = (id: string, act: () => void) => {
    const step = steps.get(id);
    if (step) inside.flush(step);
    act();
  };

  const withdraw = (id: string, reason?: string) => {
    const why = wordOf(reason);
    inside.emit({
      type: 'ask.closed',
      at: inside.at(),
      ask: id,
      state: 'withdrawn',
      ...(why && { reason: why }),
    });
  };

  const answer = (id: string, given: PermissionAnswer | InputAnswer, how: AnsweredOptions) => {
    const at = inside.at();
    const by = how.speaker?.name ?? inside.by;
    const reason = wordOf(how.reason);
    const closing = { ...(reason && { reason }) };
    const who = { by, ...(how.speaker && { speaker: how.speaker }) };
    if ('action' in given) {
      if (given.action === 'cancel') return withdraw(id, how.reason);
      return inside.emit({
        type: 'ask.closed',
        at,
        ask: id,
        state: 'answered',
        answer: {
          choice: given.action,
          ...who,
          ...(inside.details && given.content && { input: given.content }),
        },
        ...closing,
      });
    }
    const allowed = given.behavior === 'allow';
    const step = steps.get(id);
    if (step) inside.flush(step);
    if (!allowed && step) inside.refusals.set(step, '');
    const kept = allowed && (given.updatedPermissions ?? []).length > 0;
    inside.emit({
      type: 'ask.closed',
      at,
      ask: id,
      state: 'answered',
      answer: {
        choice: kept ? 'always' : given.behavior,
        ...who,
        ...(!allowed && given.message && { text: given.message }),
        ...(given.interrupt && { interrupt: true }),
        ...(allowed && inside.details && given.updatedInput && { input: given.updatedInput }),
      },
      ...closing,
    });
    if (given.interrupt) inside.interrupt();
  };

  const sessions = new Set<string>(
    options.resume
      ? replay(options.resume)
          .runs.flatMap((run) => (Array.isArray(run.sessions) ? run.sessions : []))
          .map((each) => each.session)
      : [],
  );
  let armed: { notes?: string } | null = null;
  const fresh = (session: string, notes?: string) => {
    sessions.add(session);
    armed = null;
    inside.emit({
      type: 'session.started',
      at: inside.at(),
      run: inside.root(),
      session,
      ...(notes && { notes }),
    });
  };

  const read = (message: unknown, at?: string): RunEvent[] => {
    const line = record(message);
    if (line?.type === 'rate_limit_event') {
      const info = record(line.rate_limit_info);
      if (!info) return [];
      return inside.collect(at, () =>
        inside.onStart(() =>
          inside.emit({ type: 'limit.reported', at: inside.at(), run: inside.root(), ...limitOf(info) }),
        ),
      );
    }
    const before = reader.source.session;
    const events = reader.read(message, at);
    const session = text(line?.session_id);
    const begins = line?.type === 'system' && line.subtype === 'init';
    if (!armed || !begins || !session || session === before || sessions.has(session)) return events;
    const notes = armed.notes;
    if (!before) {
      armed = null;
      return events;
    }
    return [...events, ...inside.collect(undefined, () => fresh(session, notes))];
  };

  return {
    read,
    prompt: (said, more = [], at) => {
      const given: PromptOptions = Array.isArray(more)
        ? { attachments: more, ...(at && { at }) }
        : { ...more, ...(at && !more.at && { at }) };
      return inside.collect(given.at, () => {
        inside.wake();
        inside.onStart(() =>
          inside.personTurn(inside.root(), said, '', given.attachments ?? [], given.speaker),
        );
      });
    },
    asked: (request, more) => {
      const need = optionsOf<AskedOptions>(more);
      return inside.collect(need.at, () => inside.onStart(() => askFor(request, need)));
    },
    answered: (id, given, more) => {
      const how = optionsOf<AnsweredOptions>(more);
      return inside.collect(how.at, () => answer(id, given, how));
    },
    withdrawn: (id, reason, at) => inside.collect(at, () => handle(id, () => withdraw(id, reason))),
    deferred: (id, until, at) =>
      inside.collect(at, () =>
        handle(id, () =>
          inside.emit({ type: 'ask.deferred', at: inside.at(), ask: id, ...(isTime(until) && { until }) }),
        ),
      ),
    resumed: (id, at) =>
      inside.collect(at, () =>
        handle(id, () => inside.emit({ type: 'ask.resumed', at: inside.at(), ask: id })),
      ),
    reminded: (id, handled = {}) =>
      inside.collect(handled.at, () =>
        handle(id, () =>
          inside.emit({
            type: 'ask.reminded',
            at: inside.at(),
            ask: id,
            ...(handled.to && { to: handled.to }),
            ...(handled.by && { by: handled.by }),
          }),
        ),
      ),
    relayed: (id, to, handled = {}) =>
      inside.collect(handled.at, () =>
        handle(id, () =>
          inside.emit({
            type: 'ask.relayed',
            at: inside.at(),
            ask: id,
            to,
            ...(handled.by && { by: handled.by }),
          }),
        ),
      ),
    fresh: (start = {}) =>
      inside.collect(start.at, () => {
        const notes = start.notes ?? armed?.notes;
        const session = start.session;
        if (!session) return void (armed = { ...(notes && { notes }) });
        inside.onStart(() => {
          if (session !== reader.source.session && !sessions.has(session)) fresh(session, notes);
        });
      }),
    checkpoint: (id, files, at) =>
      inside.collect(at, () =>
        inside.onStart(() =>
          inside.emit({
            type: 'checkpoint',
            at: inside.at(),
            run: inside.root(),
            id,
            ...(files && { files }),
          }),
        ),
      ),
    restored: (id, at) =>
      inside.collect(at, () =>
        inside.emit({ type: 'checkpoint.restored', at: inside.at(), run: inside.root(), checkpoint: id }),
      ),
    interrupted: (at) => inside.collect(at, () => inside.interrupt()),
    end: (at) => reader.end(at),
    get source() {
      return reader.source;
    },
  };
}
