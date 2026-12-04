import { readerCore, type Resumable } from '../claude-code/claude-code.ts';
import { stepLabelOf } from '../claude-code/tools.ts';
import type { RunEvent, Source } from '../record/events.ts';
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

export interface AgentSdkReader {
  read(message: unknown, at?: string): RunEvent[];
  prompt(text: string, attachments?: Attached[] | PromptOptions, at?: string): RunEvent[];
  asked(request: PermissionRequest | InputRequest, at?: string): RunEvent[];
  answered(id: string, answer: PermissionAnswer | InputAnswer, at?: string): RunEvent[];
  checkpoint(id: string, files?: string[], at?: string): RunEvent[];
  restored(id: string, at?: string): RunEvent[];
  interrupted(at?: string): RunEvent[];
  end(at?: string): RunEvent[];
  readonly source: Source;
}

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

  const askFor = (request: PermissionRequest | InputRequest) => {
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
        },
      });
      return;
    }
    if (ASKED_BY_THEIR_CALL.has(request.tool)) return;
    const step = request.toolUseID;
    inside.heard.add(step);
    steps.set(request.id, step);
    inside.whenStep(step, () => permission(request));
  };

  const permission = (request: PermissionRequest) => {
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
      },
    });
  };

  const answer = (id: string, given: PermissionAnswer | InputAnswer) => {
    const at = inside.at();
    const by = inside.by;
    if ('action' in given) {
      if (given.action === 'cancel')
        return inside.emit({ type: 'ask.closed', at, ask: id, state: 'withdrawn' });
      return inside.emit({
        type: 'ask.closed',
        at,
        ask: id,
        state: 'answered',
        answer: {
          choice: given.action,
          by,
          ...(inside.details && given.content && { input: given.content }),
        },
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
        by,
        ...(!allowed && given.message && { text: given.message }),
        ...(given.interrupt && { interrupt: true }),
        ...(allowed && inside.details && given.updatedInput && { input: given.updatedInput }),
      },
    });
    if (given.interrupt) inside.interrupt();
  };

  return {
    read: (message, at) => reader.read(message, at),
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
    asked: (request, at) => inside.collect(at, () => inside.onStart(() => askFor(request))),
    answered: (id, given, at) => inside.collect(at, () => answer(id, given)),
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
