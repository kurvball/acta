import {
  ASK_KINDS,
  ASK_STATES,
  ASK_WAITING,
  ATTACHMENT_KINDS,
  CALLOUT_TONES,
  CHOICE_INTENTS,
  DOC_STATES,
  FILE_CHANGES,
  QUORUMS,
  RUN_STATES,
  SECTION_STATES,
  SPEAKER_KINDS,
  STEP_KINDS,
  STEP_STATES,
  TODO_STATES,
  TURN_STATES,
} from '../src/record/model.ts';

export type Schema = Record<string, unknown>;

export const ID = 'https://acta.kurvball.ca/schema/v1/';
export const string: Schema = { type: 'string' };
export const id: Schema = { type: 'string', minLength: 1 };
export const time: Schema = { type: 'string', format: 'date-time' };
export const oneOf = (values: readonly string[]): Schema => ({ type: 'string', enum: [...values] });
export const list = (items: Schema): Schema => ({ type: 'array', items });
export const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });
export const object = (properties: Schema, required: string[]): Schema => ({
  type: 'object',
  properties,
  required,
});
export const without = (values: readonly string[], left: string): string[] =>
  values.filter((value) => value !== left);

export function blockOf(kind: string, fields: Schema, required: string[]): Schema {
  return {
    if: { properties: { kind: { const: kind } }, required: ['kind'] },
    then: object(fields, required),
  };
}

export function refsOf(value: unknown, found: Set<string>): Set<string> {
  if (Array.isArray(value)) for (const item of value) refsOf(item, found);
  else if (value && typeof value === 'object')
    for (const [key, inner] of Object.entries(value)) {
      if (key === '$ref' && typeof inner === 'string') found.add(inner.replace('#/$defs/', ''));
      else refsOf(inner, found);
    }
  return found;
}

export function used(root: Schema, defs: Record<string, Schema>): Record<string, Schema> {
  const names = new Set<string>();
  const visit = (value: unknown): void => {
    for (const name of refsOf(value, new Set()))
      if (!names.has(name)) {
        names.add(name);
        visit(defs[name]);
      }
  };
  visit(root);
  return Object.fromEntries(Object.entries(defs).filter(([name]) => names.has(name)));
}

export const fork = object({ reason: string, step: id, group: id }, ['reason']);
export const join = object({ into: id, quorum: oneOf(QUORUMS) }, ['into', 'quorum']);
export const sha256: Schema = { type: 'string', pattern: '^[0-9a-f]{64}$' };
export const word: Schema = { type: 'string', pattern: '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' };
export const role = object(
  {
    id: word,
    version: { type: 'integer', minimum: 1 },
    hash: sha256,
  },
  ['id', 'version', 'hash'],
);
export const told = object({ role, rendering: sha256, target: word, turn: word }, [
  'role',
  'rendering',
  'target',
]);
export const spelled: Schema = { type: 'string', pattern: '^[a-z][a-z0-9_.-]*$' };
export const count: Schema = { type: 'integer', minimum: 0 };
export const origin = object({ run: id, session: string, turn: id }, ['run']);
export const runFields = {
  id,
  title: string,
  name: string,
  kind: word,
  project: string,
  origin: ref('Origin'),
  parent: id,
  activity: string,
  fork,
  join,
  model: string,
  told,
  cwd: string,
};
export const todo = object({ text: string, state: oneOf(TODO_STATES), doing: string }, ['text', 'state']);
export const askFields = {
  kind: word,
  multiple: { type: 'boolean' },
  tool: string,
  title: string,
  why: string,
  path: string,
  suggestions: list({}),
  confirm: oneOf(['explicit']),
  remember: { type: 'boolean' },
  input: {},
};
export const needFields = { for: ref('Speaker'), consequence: string, goesAhead: time };
export const answerFields = {
  choice: id,
  choices: list(id),
  text: string,
  by: string,
  speaker: ref('Speaker'),
  input: {},
  interrupt: { type: 'boolean' },
};
export const usage = object(
  { input: count, output: count, cacheRead: count, cacheWrite: count, reasoning: count },
  [],
);
export const tool = object({ name: string, call: string, input: {} }, ['name']);
export const fraction: Schema = { type: 'number', minimum: 0 };
export const limitFields = {
  window: spelled,
  utilization: fraction,
  resets: time,
  status: spelled,
  threshold: fraction,
};
export const slot = object(
  { response: { type: 'integer', minimum: 1 }, call: { type: 'integer', minimum: 1 } },
  ['response', 'call'],
);

export const DEFS: Record<string, Schema> = {
  RunState: oneOf(RUN_STATES),
  Run: object(
    {
      ...runFields,
      state: ref('RunState'),
      reason: word,
      started: time,
      ended: time,
      todos: list(ref('Todo')),
      checkpoints: list(ref('Checkpoint')),
      compactions: list(ref('Compaction')),
      limits: list(ref('Limit')),
      sessions: list(ref('FreshStart')),
    },
    ['id', 'title', 'state', 'started'],
  ),
  Origin: origin,
  Limit: object({ ...limitFields, at: time }, ['window', 'at']),
  FreshStart: object({ session: id, notes: string, at: time }, ['session', 'at']),
  Todo: todo,
  Checkpoint: object({ id, turn: id, files: list(string), at: time, restored: time }, ['id', 'at']),
  Compaction: object({ trigger: word, before: count, after: count, at: time }, ['trigger', 'at']),
  Speaker: object({ kind: oneOf(SPEAKER_KINDS), name: string, onBehalfOf: string }, ['kind', 'name']),
  Attachment: object(
    { id, name: string, kind: oneOf(ATTACHMENT_KINDS), size: { type: 'number', minimum: 0 } },
    ['id', 'name', 'kind'],
  ),
  Step: object(
    {
      id,
      kind: oneOf(STEP_KINDS),
      label: string,
      state: oneOf(STEP_STATES),
      detail: string,
      started: time,
      ended: time,
      run: id,
      ownKind: word,
      tool: ref('Tool'),
      slot: ref('Slot'),
      reason: word,
      exit: { type: 'integer' },
      files: list(ref('StepFile')),
    },
    ['id', 'kind', 'label', 'state', 'started'],
  ),
  Tool: tool,
  Slot: slot,
  Usage: usage,
  StepFile: object({ path: string, change: oneOf(FILE_CHANGES), added: count, removed: count }, [
    'path',
    'change',
  ]),
  Call: object(
    {
      response: { type: 'integer', minimum: 1 },
      id: string,
      model: string,
      provider: spelled,
      finish: spelled,
      usage: ref('Usage'),
    },
    ['usage'],
  ),
  Turn: object(
    {
      id,
      run: id,
      speaker: ref('Speaker'),
      text: string,
      activity: string,
      state: oneOf(TURN_STATES),
      steps: list(ref('Step')),
      attachments: list(ref('Attachment')),
      started: time,
      ended: time,
      said: list(object({ response: { type: 'integer', minimum: 1 }, text: string }, ['text'])),
      calls: list(ref('Call')),
      usage: ref('Usage'),
      model: string,
      provider: spelled,
      finish: spelled,
      reason: word,
      output: {},
      streaming: string,
    },
    ['id', 'run', 'speaker', 'text', 'state', 'steps', 'attachments', 'started'],
  ),
  Choice: object({ id, label: string, intent: oneOf(CHOICE_INTENTS) }, ['id', 'label']),
  Answer: object({ ...answerFields, at: time }, ['by', 'at']),
  Ask: object(
    {
      id,
      run: id,
      step: id,
      from: string,
      says: string,
      choices: list(ref('Choice')),
      other: { type: 'boolean' },
      risk: string,
      command: string,
      waiting: oneOf(ASK_WAITING),
      state: oneOf(ASK_STATES),
      asked: time,
      answer: ref('Answer'),
      ...askFields,
      kind: oneOf(ASK_KINDS),
      ownKind: word,
      ...needFields,
      deferred: ref('Deferral'),
      reminders: list(ref('Reminder')),
      relays: list(ref('Relay')),
      reason: word,
    },
    ['id', 'run', 'from', 'says', 'choices', 'waiting', 'state', 'asked'],
  ),
  Deferral: object({ at: time, until: time }, ['at']),
  Reminder: object({ at: time, to: ref('Speaker'), by: ref('Speaker') }, ['at']),
  Relay: object({ at: time, to: ref('Speaker'), by: ref('Speaker') }, ['at', 'to']),
  FileEntry: object({ path: string, change: oneOf(FILE_CHANGES) }, ['path', 'change']),
  Block: {
    ...object({ kind: id }, ['kind']),
    allOf: [
      blockOf('text', { text: string }, ['text']),
      blockOf('callout', { tone: oneOf(CALLOUT_TONES), text: string, title: string }, ['tone', 'text']),
      blockOf('quote', { text: string, source: string, run: id }, ['text']),
      blockOf('figure', { alt: string, src: string, caption: string }, ['alt']),
      blockOf('files', { files: list(ref('FileEntry')) }, ['files']),
      blockOf('code', { code: string, language: string }, ['code']),
    ],
  },
  Section: object(
    {
      id,
      heading: string,
      state: oneOf(SECTION_STATES),
      blocks: list(ref('Block')),
      before: string,
      changedBy: ref('Speaker'),
    },
    ['id', 'heading', 'blocks'],
  ),
  Doc: object(
    { id, run: id, title: string, kind: string, state: oneOf(DOC_STATES), sections: list(ref('Section')) },
    ['id', 'title', 'sections'],
  ),
};
