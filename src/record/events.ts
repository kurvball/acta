import type {
  Answer,
  Ask,
  Todo,
  Attachment,
  Doc,
  FreshStart,
  Limit,
  Run,
  RunState,
  Speaker,
  Step,
  StepFile,
  StepState,
  TurnState,
  Usage,
} from './model.ts';

export type RunEvent =
  | { type: 'run.started'; at: string; run: Omit<Run, 'state' | 'started' | 'ended'> & { state?: RunState } }
  | { type: 'run.state'; at: string; run: string; state: RunState; reason?: string }
  | { type: 'run.activity'; at: string; run: string; activity: string | null }
  | {
      type: 'turn.started';
      at: string;
      turn: { id: string; run: string; speaker: Speaker; attachments?: Attachment[] };
    }
  | {
      type: 'turn.text';
      at: string;
      turn: string;
      text: string;
      mode: 'append' | 'replace';
      response?: number;
      partial?: boolean;
    }
  | { type: 'turn.activity'; at: string; turn: string; activity: string | null }
  | {
      type: 'turn.usage';
      at: string;
      turn: string;
      response?: number;
      id?: string;
      model?: string;
      provider?: string;
      finish?: string;
      usage: Usage;
    }
  | {
      type: 'turn.ended';
      at: string;
      turn: string;
      state: Exclude<TurnState, 'streaming'>;
      reason?: string;
      output?: unknown;
    }
  | {
      type: 'step.started';
      at: string;
      turn: string;
      step: Pick<Step, 'id' | 'label' | 'run' | 'tool' | 'slot'> & { kind: string };
    }
  | {
      type: 'step.ended';
      at: string;
      step: string;
      state: Exclude<StepState, 'running'>;
      detail?: string;
      reason?: string;
      exit?: number;
      files?: StepFile[];
    }
  | {
      type: 'ask.opened';
      at: string;
      ask: Omit<Ask, 'state' | 'asked' | 'answer' | 'kind' | 'ownKind' | AskHandling> & { kind?: string };
    }
  | {
      type: 'ask.closed';
      at: string;
      ask: string;
      state: 'answered' | 'withdrawn';
      answer?: Omit<Answer, 'at'>;
      reason?: string;
    }
  | { type: 'ask.deferred'; at: string; ask: string; until?: string }
  | { type: 'ask.resumed'; at: string; ask: string }
  | { type: 'ask.reminded'; at: string; ask: string; to?: Speaker; by?: Speaker }
  | { type: 'ask.relayed'; at: string; ask: string; to: Speaker; by?: Speaker }
  | { type: 'doc.set'; at: string; doc: Doc }
  | { type: 'todo.set'; at: string; run: string; turn?: string; items: Todo[] }
  | { type: 'checkpoint'; at: string; run: string; turn?: string; id: string; files?: string[] }
  | { type: 'checkpoint.restored'; at: string; run: string; checkpoint: string }
  | { type: 'context.compacted'; at: string; run: string; trigger: string; before?: number; after?: number }
  | ({ type: 'limit.reported'; at: string; run: string } & Omit<Limit, 'at'>)
  | ({ type: 'session.started'; at: string; run: string } & Omit<FreshStart, 'at'>);

type AskHandling = 'deferred' | 'reminders' | 'relays' | 'reason';

export type RunEventType = RunEvent['type'];

export const RUN_EVENT_TYPES = [
  'run.started',
  'run.state',
  'run.activity',
  'turn.started',
  'turn.text',
  'turn.activity',
  'turn.usage',
  'turn.ended',
  'step.started',
  'step.ended',
  'ask.opened',
  'ask.closed',
  'doc.set',
  'todo.set',
  'checkpoint',
  'checkpoint.restored',
  'context.compacted',
  'ask.deferred',
  'ask.resumed',
  'ask.reminded',
  'ask.relayed',
  'limit.reported',
  'session.started',
] as const satisfies readonly RunEventType[];

export interface Source {
  kind: string;
  version?: string;
  session?: string;
}

export interface RunRecord {
  version: 1;
  source: Source;
  title?: string;
  events: RunEvent[];
}
