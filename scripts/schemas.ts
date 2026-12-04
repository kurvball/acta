import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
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
  TURN_STATES,
} from '../src/record/model.ts';
import { fromClaudeCode } from '../src/claude-code/claude-code.ts';
import { readLines, subagentsBeside } from '../src/cli/record.ts';
import type { RunRecord } from '../src/record/events.ts';
import { replay } from '../src/record/reduce.ts';

type Schema = Record<string, unknown>;

const ID = 'https://acta.kurvball.ca/schema/v1/';
const string: Schema = { type: 'string' };
const id: Schema = { type: 'string', minLength: 1 };
const time: Schema = { type: 'string', format: 'date-time' };
const oneOf = (values: readonly string[]): Schema => ({ type: 'string', enum: [...values] });
const list = (items: Schema): Schema => ({ type: 'array', items });
const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });
const object = (properties: Schema, required: string[]): Schema => ({ type: 'object', properties, required });
const without = (values: readonly string[], left: string): string[] =>
  values.filter((value) => value !== left);

const fork = object({ reason: string, step: id, group: id }, ['reason']);
const join = object({ into: id, quorum: oneOf(QUORUMS) }, ['into', 'quorum']);
const sha256: Schema = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const word: Schema = { type: 'string', pattern: '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' };
const role = object(
  {
    id: word,
    version: { type: 'integer', minimum: 1 },
    hash: sha256,
  },
  ['id', 'version', 'hash'],
);
const told = object({ role, rendering: sha256, target: word }, ['role', 'rendering', 'target']);
const runFields = { id, title: string, parent: id, activity: string, fork, join, model: string, told };

const DEFS: Record<string, Schema> = {
  RunState: oneOf(RUN_STATES),
  Run: object({ ...runFields, state: ref('RunState'), started: time, ended: time }, [
    'id',
    'title',
    'state',
    'started',
  ]),
  Speaker: object({ kind: oneOf(SPEAKER_KINDS), name: string }, ['kind', 'name']),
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
    },
    ['id', 'kind', 'label', 'state', 'started'],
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
    },
    ['id', 'run', 'speaker', 'text', 'state', 'steps', 'attachments', 'started'],
  ),
  Choice: object({ id, label: string, intent: oneOf(CHOICE_INTENTS) }, ['id', 'label']),
  Answer: object({ choice: id, text: string, by: string, at: time }, ['by', 'at']),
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
    },
    ['id', 'run', 'from', 'says', 'choices', 'waiting', 'state', 'asked'],
  ),
  FileEntry: object({ path: string, change: oneOf(FILE_CHANGES) }, ['path', 'change']),
  Block: {
    oneOf: [
      object({ kind: { const: 'text' }, text: string }, ['kind', 'text']),
      object({ kind: { const: 'callout' }, tone: oneOf(CALLOUT_TONES), text: string, title: string }, [
        'kind',
        'tone',
        'text',
      ]),
      object({ kind: { const: 'quote' }, text: string, source: string, run: id }, ['kind', 'text']),
      object({ kind: { const: 'figure' }, alt: string, src: string, caption: string }, ['kind', 'alt']),
      object({ kind: { const: 'files' }, files: list(ref('FileEntry')) }, ['kind', 'files']),
      object({ kind: { const: 'code' }, code: string, language: string }, ['kind', 'code']),
    ],
  },
  Section: object(
    { id, heading: string, state: oneOf(SECTION_STATES), blocks: list(ref('Block')), before: string },
    ['id', 'heading', 'blocks'],
  ),
  Doc: object(
    { id, run: id, title: string, kind: string, state: oneOf(DOC_STATES), sections: list(ref('Section')) },
    ['id', 'title', 'sections'],
  ),
};

export function runModelSchema(): Schema {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `${ID}run-model.schema.json`,
    title: 'Acta run model',
    description:
      'A record folded into its state at one moment: the runs, their turns and steps, the asks and the documents.',
    ...object(
      { runs: list(ref('Run')), turns: list(ref('Turn')), asks: list(ref('Ask')), docs: list(ref('Doc')) },
      ['runs', 'turns', 'asks', 'docs'],
    ),
    $defs: DEFS,
  };
}

function event(type: string, fields: Schema, required: string[]): Schema {
  return {
    if: { properties: { type: { const: type } }, required: ['type'] },
    then: object({ at: time, ...fields }, required),
  };
}

export function recordSchema(): Schema {
  const runStart = object({ ...runFields, state: ref('RunState') }, ['id', 'title']);
  const turnStart = object({ id, run: id, speaker: ref('Speaker'), attachments: list(ref('Attachment')) }, [
    'id',
    'run',
    'speaker',
  ]);
  const stepStart = object({ id, kind: word, label: string, run: id }, ['id', 'kind', 'label']);
  const askOpen = object(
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
    },
    ['id', 'run', 'from', 'says', 'choices', 'waiting'],
  );
  const nullable = { type: ['string', 'null'] };
  const events = [
    event('run.started', { run: runStart }, ['run']),
    event('run.state', { run: id, state: ref('RunState') }, ['run', 'state']),
    event('run.activity', { run: id, activity: nullable }, ['run', 'activity']),
    event('turn.started', { turn: turnStart }, ['turn']),
    event('turn.text', { turn: id, text: string, mode: oneOf(['append', 'replace']) }, [
      'turn',
      'text',
      'mode',
    ]),
    event('turn.activity', { turn: id, activity: nullable }, ['turn', 'activity']),
    event('turn.ended', { turn: id, state: oneOf(without(TURN_STATES, 'streaming')) }, ['turn', 'state']),
    event('step.started', { turn: id, step: stepStart }, ['turn', 'step']),
    event('step.ended', { step: id, state: oneOf(without(STEP_STATES, 'running')), detail: string }, [
      'step',
      'state',
    ]),
    event('ask.opened', { ask: askOpen }, ['ask']),
    event(
      'ask.closed',
      {
        ask: id,
        state: oneOf(without(ASK_STATES, 'open')),
        answer: object({ choice: id, text: string, by: string }, ['by']),
      },
      ['ask', 'state'],
    ),
    event('doc.set', { doc: ref('Doc') }, ['doc']),
  ];
  const source = object({ kind: word, version: string, session: string }, ['kind']);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `${ID}record.schema.json`,
    title: 'Acta record',
    description:
      'What an agent did, as events in time order. Folding them gives the run model at any moment. Readers ignore fields and event types they do not know.',
    ...object(
      { version: { const: 1 }, source: ref('Source'), title: string, events: list(ref('RunEvent')) },
      ['version', 'source', 'events'],
    ),
    $defs: {
      ...DEFS,
      Source: source,
      RunEvent: { ...object({ type: id, at: time }, ['type', 'at']), allOf: events },
    },
  };
}

export const schemaText = (schema: Schema): string => `${JSON.stringify(schema, null, 2)}\n`;

const FORKED = fileURLToPath(new URL('../test/fixtures/transcripts/forked/session.jsonl', import.meta.url));

const HAND: RunRecord = {
  version: 1,
  source: { kind: 'hand' },
  title: 'Fix the basket total',
  events: [
    { type: 'run.started', at: '2026-01-15T12:00:00Z', run: { id: 'r1', title: 'Fix the basket total' } },
    {
      type: 'turn.started',
      at: '2026-01-15T12:00:01Z',
      turn: { id: 't1', run: 'r1', speaker: { kind: 'person', name: 'Robin' } },
    },
    {
      type: 'turn.text',
      at: '2026-01-15T12:00:01Z',
      turn: 't1',
      text: 'Why is the total wrong?',
      mode: 'replace',
    },
    { type: 'turn.ended', at: '2026-01-15T12:00:01Z', turn: 't1', state: 'done' },
    { type: 'run.state', at: '2026-01-15T12:00:02Z', run: 'r1', state: 'done' },
  ],
};

export function samples(): Record<string, unknown> {
  const forked = fromClaudeCode(readLines(readFileSync(FORKED, 'utf8')).lines, {
    subagents: subagentsBeside(FORKED),
  });
  return {
    'record-hand.json': HAND,
    'record-forked.json': forked,
    'run-model-forked.json': replay(forked),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = fileURLToPath(new URL('../schema/v1/', import.meta.url));
  writeFileSync(`${folder}run-model.schema.json`, schemaText(runModelSchema()));
  writeFileSync(`${folder}record.schema.json`, schemaText(recordSchema()));
  mkdirSync(`${folder}samples`, { recursive: true });
  for (const [name, sample] of Object.entries(samples()))
    writeFileSync(`${folder}samples/${name}`, `${JSON.stringify(sample, null, 2)}\n`);
  process.stdout.write('Wrote the record and run model schemas in schema/v1/, and their samples.\n');
}
