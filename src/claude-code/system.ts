import type { RunEvent } from '../record/events.ts';
import type { Attachment, RunState, Speaker } from '../record/model.ts';
import { record, text, type Json } from './tools.ts';

export interface Inside {
  emit(event: RunEvent): void;
  at(): string;
  root(): string;
  started(): boolean;
  owner(step: string): string | undefined;
  childOf(step: string): string | undefined;
  speaker(owner: string): string;
  by: string;
  details: boolean;
  heard: Set<string>;
  refusals: Map<string, string>;
  endTurn(owner: string, state: 'done' | 'stopped' | 'failed', reason?: string): void;
  personTurn(
    owner: string,
    said: string,
    key: string,
    attachments: Omit<Attachment, 'id'>[],
    speaker?: Speaker,
  ): void;
  interrupt(): void;
  wake(): void;
  collect(given: string | undefined, act: () => void): RunEvent[];
  onStart(act: () => void): void;
  whenStep(step: string, act: () => void): void;
  flush(step: string): void;
}

const WORD = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function wordOf(value: unknown): string | undefined {
  const word = text(value)
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  return WORD.test(word) ? word : undefined;
}

const TASK_STATES: Record<string, RunState> = {
  pending: 'working',
  running: 'working',
  paused: 'waiting',
  completed: 'done',
  failed: 'failed',
  killed: 'stopped',
  stopped: 'stopped',
};

const count = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);

export function systemReader(inside: Inside): (line: Json, owner: string) => void {
  const tasks = new Map<string, string>();
  const settle = (run: string, status: string) => {
    const state = TASK_STATES[status];
    if (!state) return;
    if (state === 'done' || state === 'failed' || state === 'stopped')
      inside.endTurn(run, state === 'done' ? 'done' : state);
    inside.emit({
      type: 'run.state',
      at: inside.at(),
      run,
      state,
      ...(state === 'failed' && { reason: 'error' }),
    });
  };
  return (line, owner) => {
    const at = inside.at();
    const subtype = text(line.subtype);
    if (subtype === 'compact_boundary') {
      const meta = record(line.compact_metadata) ?? record(line.compactMetadata) ?? {};
      const before = count(meta.pre_tokens) ?? count(meta.preTokens);
      const after = count(meta.post_tokens) ?? count(meta.postTokens);
      inside.emit({
        type: 'context.compacted',
        at,
        run: owner,
        trigger: wordOf(meta.trigger) ?? 'auto',
        ...(before !== undefined && { before }),
        ...(after !== undefined && { after }),
      });
    } else if (subtype === 'permission_denied') {
      const step = text(line.tool_use_id);
      if (!step) return;
      inside.heard.add(step);
      inside.refusals.set(step, wordOf(line.decision_reason_type) ?? 'rule');
    } else if (subtype === 'task_started') {
      const id = text(line.task_id);
      const child = inside.childOf(text(line.tool_use_id));
      if (!id || tasks.has(id)) return;
      if (child) return void tasks.set(id, child);
      const root = tasks.get(text(line.parent_task_id)) ?? inside.root();
      const run = `${root}/task:${id}`;
      const reason = text(line.description) || 'A background task';
      tasks.set(id, run);
      inside.emit({
        type: 'run.started',
        at,
        run: { id: run, title: reason, parent: root, fork: { reason }, join: { into: root, quorum: 'each' } },
      });
    } else if (subtype === 'task_updated') {
      const run = tasks.get(text(line.task_id));
      const status = text(record(line.patch)?.status);
      if (run && status) settle(run, status);
    } else if (subtype === 'task_notification') {
      const run = tasks.get(text(line.task_id));
      if (run) settle(run, text(line.status));
    }
  };
}
