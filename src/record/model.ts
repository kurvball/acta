export const RUN_STATES = ['working', 'waiting', 'done', 'failed', 'stopped'] as const;
export const QUORUMS = ['all', 'each', 'none'] as const;
export const SPEAKER_KINDS = ['person', 'agent', 'teammate', 'system'] as const;
export const TURN_STATES = ['streaming', 'done', 'stopped', 'failed'] as const;
export const STEP_KINDS = ['think', 'read', 'edit', 'search', 'command', 'web', 'tool', 'note'] as const;
export const STEP_STATES = ['running', 'ok', 'failed', 'refused'] as const;
export const ASK_WAITING = ['blocked', 'going-ahead', 'your-call'] as const;
export const ASK_STATES = ['open', 'answered', 'withdrawn'] as const;
export const ATTACHMENT_KINDS = ['file', 'image', 'text'] as const;
export const SECTION_STATES = ['writing', 'ready', 'changed'] as const;
export const DOC_STATES = ['draft', 'writing', 'ready'] as const;
export const CHOICE_INTENTS = ['approve', 'decline'] as const;
export const CALLOUT_TONES = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export const FILE_CHANGES = ['added', 'changed', 'removed', 'read'] as const;

export type RunState = (typeof RUN_STATES)[number];
export type Quorum = (typeof QUORUMS)[number];
export type SpeakerKind = (typeof SPEAKER_KINDS)[number];
export type TurnState = (typeof TURN_STATES)[number];
export type StepKind = (typeof STEP_KINDS)[number];
export type StepState = (typeof STEP_STATES)[number];
export type AskWaiting = (typeof ASK_WAITING)[number];
export type AskState = (typeof ASK_STATES)[number];
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];
export type SectionState = (typeof SECTION_STATES)[number];
export type DocState = (typeof DOC_STATES)[number];
export type ChoiceIntent = (typeof CHOICE_INTENTS)[number];
export type CalloutTone = (typeof CALLOUT_TONES)[number];
export type FileChange = (typeof FILE_CHANGES)[number];

export interface Told {
  role: { id: string; version: number; hash: string };
  rendering: string;
  target: string;
}

export interface Run {
  id: string;
  title: string;
  parent?: string;
  activity?: string;
  fork?: { reason: string; step?: string; group?: string };
  join?: { into: string; quorum: Quorum };
  state: RunState;
  started: string;
  ended?: string;
  model?: string;
  told?: Told;
  cwd?: string;
  reason?: string;
}

export interface Usage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
}

export interface ToolCall {
  name: string;
  call?: string;
  input?: unknown;
}

export interface Slot {
  response: number;
  call: number;
}

export interface StepFile {
  path: string;
  change: FileChange;
  added?: number;
  removed?: number;
}

export interface Speaker {
  kind: SpeakerKind;
  name: string;
}

export interface Attachment {
  id: string;
  name: string;
  kind: AttachmentKind;
  size?: number;
}

export interface Step {
  id: string;
  kind: StepKind;
  label: string;
  state: StepState;
  detail?: string;
  started: string;
  ended?: string;
  run?: string;
  ownKind?: string;
  tool?: ToolCall;
  slot?: Slot;
  reason?: string;
  exit?: number;
  files?: StepFile[];
}

export interface Said {
  response?: number;
  text: string;
}

export interface Call {
  response?: number;
  id?: string;
  model?: string;
  provider?: string;
  finish?: string;
  usage: Usage;
}

export interface Turn {
  id: string;
  run: string;
  speaker: Speaker;
  text: string;
  activity?: string;
  state: TurnState;
  steps: Step[];
  attachments: Attachment[];
  started: string;
  ended?: string;
  said?: Said[];
  calls?: Call[];
  usage?: Usage;
  model?: string;
  provider?: string;
  finish?: string;
  reason?: string;
  output?: unknown;
}

export interface Choice {
  id: string;
  label: string;
  intent?: ChoiceIntent;
}

export interface Answer {
  choice?: string;
  text?: string;
  by: string;
  at: string;
}

export interface Ask {
  id: string;
  run: string;
  step?: string;
  from: string;
  says: string;
  choices: Choice[];
  other?: boolean;
  risk?: string;
  command?: string;
  waiting: AskWaiting;
  state: AskState;
  asked: string;
  answer?: Answer;
}

export interface FileEntry {
  path: string;
  change: FileChange;
}

export type Block =
  | { kind: 'text'; text: string }
  | { kind: 'callout'; tone: CalloutTone; text: string; title?: string }
  | { kind: 'quote'; text: string; source?: string; run?: string }
  | { kind: 'figure'; alt: string; src?: string; caption?: string }
  | { kind: 'files'; files: FileEntry[] }
  | { kind: 'code'; code: string; language?: string };

export interface Section {
  id: string;
  heading: string;
  state?: SectionState;
  blocks: Block[];
  before?: string;
}

export interface Doc {
  id: string;
  run?: string;
  title: string;
  kind?: string;
  state?: DocState;
  sections: Section[];
}

export interface RunModel {
  runs: Run[];
  turns: Turn[];
  asks: Ask[];
  docs: Doc[];
}

export const emptyModel = (): RunModel => ({ runs: [], turns: [], asks: [], docs: [] });

export const isSettled = (state: RunState): boolean =>
  state === 'done' || state === 'failed' || state === 'stopped';
