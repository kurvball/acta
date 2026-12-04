import type {
  Answer,
  Ask,
  Attachment,
  Doc,
  Run,
  RunState,
  Speaker,
  Step,
  StepState,
  TurnState,
} from './model.ts';

export type RunEvent =
  | { type: 'run.started'; at: string; run: Omit<Run, 'state' | 'started' | 'ended'> & { state?: RunState } }
  | { type: 'run.state'; at: string; run: string; state: RunState }
  | { type: 'run.activity'; at: string; run: string; activity: string | null }
  | {
      type: 'turn.started';
      at: string;
      turn: { id: string; run: string; speaker: Speaker; attachments?: Attachment[] };
    }
  | { type: 'turn.text'; at: string; turn: string; text: string; mode: 'append' | 'replace' }
  | { type: 'turn.activity'; at: string; turn: string; activity: string | null }
  | { type: 'turn.ended'; at: string; turn: string; state: Exclude<TurnState, 'streaming'> }
  | {
      type: 'step.started';
      at: string;
      turn: string;
      step: Pick<Step, 'id' | 'label' | 'run'> & { kind: string };
    }
  | { type: 'step.ended'; at: string; step: string; state: Exclude<StepState, 'running'>; detail?: string }
  | { type: 'ask.opened'; at: string; ask: Omit<Ask, 'state' | 'asked' | 'answer'> }
  | {
      type: 'ask.closed';
      at: string;
      ask: string;
      state: 'answered' | 'withdrawn';
      answer?: Omit<Answer, 'at'>;
    }
  | { type: 'doc.set'; at: string; doc: Doc };

export type RunEventType = RunEvent['type'];

export const RUN_EVENT_TYPES = [
  'run.started',
  'run.state',
  'run.activity',
  'turn.started',
  'turn.text',
  'turn.activity',
  'turn.ended',
  'step.started',
  'step.ended',
  'ask.opened',
  'ask.closed',
  'doc.set',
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
