import type {
  Answer,
  Ask,
  Attachment,
  Doc,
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
  'turn.usage',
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
