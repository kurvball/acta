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
import { canonical, canonicalText } from '../src/canonical/canonical.ts';
import { twin } from '../test/records/twins.ts';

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

function blockOf(kind: string, fields: Schema, required: string[]): Schema {
  return {
    if: { properties: { kind: { const: kind } }, required: ['kind'] },
    then: object(fields, required),
  };
}

function refsOf(value: unknown, found: Set<string>): Set<string> {
  if (Array.isArray(value)) for (const item of value) refsOf(item, found);
  else if (value && typeof value === 'object')
    for (const [key, inner] of Object.entries(value)) {
      if (key === '$ref' && typeof inner === 'string') found.add(inner.replace('#/$defs/', ''));
      else refsOf(inner, found);
    }
  return found;
}

function used(root: Schema, defs: Record<string, Schema>): Record<string, Schema> {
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
const spelled: Schema = { type: 'string', pattern: '^[a-z][a-z0-9_.-]*$' };
const count: Schema = { type: 'integer', minimum: 0 };
const runFields = {
  id,
  title: string,
  parent: id,
  activity: string,
  fork,
  join,
  model: string,
  told,
  cwd: string,
};
const usage = object(
  { input: count, output: count, cacheRead: count, cacheWrite: count, reasoning: count },
  [],
);
const tool = object({ name: string, call: string, input: {} }, ['name']);
const slot = object({ response: { type: 'integer', minimum: 1 }, call: { type: 'integer', minimum: 1 } }, [
  'response',
  'call',
]);

const DEFS: Record<string, Schema> = {
  RunState: oneOf(RUN_STATES),
  Run: object({ ...runFields, state: ref('RunState'), reason: word, started: time, ended: time }, [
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
    { id, heading: string, state: oneOf(SECTION_STATES), blocks: list(ref('Block')), before: string },
    ['id', 'heading', 'blocks'],
  ),
  Doc: object(
    { id, run: id, title: string, kind: string, state: oneOf(DOC_STATES), sections: list(ref('Section')) },
    ['id', 'title', 'sections'],
  ),
};

export function runModelSchema(): Schema {
  const root = object(
    { runs: list(ref('Run')), turns: list(ref('Turn')), asks: list(ref('Ask')), docs: list(ref('Doc')) },
    ['runs', 'turns', 'asks', 'docs'],
  );
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `${ID}run-model.schema.json`,
    title: 'Acta run model',
    description:
      'A record folded into its state at one moment: the runs, their turns and steps, the asks and the documents.',
    ...root,
    $defs: used(root, DEFS),
  };
}

export function canonicalSchema(): Schema {
  const root = object(
    { version: { type: 'integer', minimum: 1 }, runs: list(ref('Run')), docs: list(ref('Doc')) },
    ['version', 'runs', 'docs'],
  );
  const defs: Record<string, Schema> = {
    ...DEFS,
    Told: told,
    Run: object(
      {
        id,
        parent: id,
        title: string,
        state: ref('RunState'),
        reason: word,
        model: string,
        told: ref('Told'),
        fork: object({ reason: string, step: id, group: id }, ['reason']),
        join,
        turns: list(ref('Turn')),
        asks: list(ref('Ask')),
        docs: list(ref('Doc')),
      },
      ['id', 'title', 'state', 'turns', 'asks', 'docs'],
    ),
    Turn: object(
      {
        id,
        speaker: ref('Speaker'),
        text: string,
        said: list(object({ response: { type: 'integer', minimum: 1 }, text: string }, ['text'])),
        state: oneOf(TURN_STATES),
        reason: word,
        model: string,
        finish: spelled,
        output: {},
        attachments: list(string),
        steps: list(ref('Step')),
      },
      ['id', 'speaker', 'text', 'state', 'steps'],
    ),
    Step: object(
      {
        id,
        kind: word,
        tool: object({ name: string, input: {} }, ['name']),
        state: oneOf(STEP_STATES),
        reason: word,
        exit: { type: 'integer' },
        files: list(ref('StepFile')),
        detail: string,
        run: id,
      },
      ['id', 'kind', 'state'],
    ),
    Ask: object(
      {
        id,
        step: id,
        from: string,
        says: string,
        choices: list(ref('Choice')),
        other: { type: 'boolean' },
        risk: string,
        command: string,
        waiting: oneOf(ASK_WAITING),
        state: oneOf(ASK_STATES),
        answer: object({ choice: id, text: string, by: string }, ['by']),
      },
      ['id', 'from', 'says', 'choices', 'waiting', 'state'],
    ),
    Doc: object(
      {
        id,
        title: string,
        kind: string,
        state: oneOf(DOC_STATES),
        sections: list(
          object(
            { heading: string, state: oneOf(SECTION_STATES), before: string, blocks: list(ref('Block')) },
            ['heading', 'blocks'],
          ),
        ),
      },
      ['id', 'title', 'sections'],
    ),
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `${ID}canonical.schema.json`,
    title: 'Acta canonical form',
    description:
      'A record in the form two runs of the same work share: structural ids, no times, usage or source ids, paths relative to each run’s folder. The algorithm page specifies every rule.',
    ...root,
    $defs: used(root, defs),
  };
}

export function checkSchema(): Schema {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `${ID}check.schema.json`,
    title: 'acta check --json',
    description:
      'What `acta check --json` prints: whether the record passes, and each problem with where it is.',
    ...object(
      {
        ok: { type: 'boolean' },
        problems: list(
          object(
            {
              path: {
                type: 'string',
                description: 'A JSON pointer into the record, or the turn the text is from',
              },
              message: string,
            },
            ['path', 'message'],
          ),
        ),
      },
      ['ok', 'problems'],
    ),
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
  const stepStart = object({ id, kind: word, label: string, run: id, tool: ref('Tool'), slot: ref('Slot') }, [
    'id',
    'kind',
    'label',
  ]);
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
    event('run.state', { run: id, state: ref('RunState'), reason: word }, ['run', 'state']),
    event('run.activity', { run: id, activity: nullable }, ['run', 'activity']),
    event('turn.started', { turn: turnStart }, ['turn']),
    event(
      'turn.text',
      {
        turn: id,
        text: string,
        mode: oneOf(['append', 'replace']),
        response: { type: 'integer', minimum: 1 },
        partial: { type: 'boolean' },
      },
      ['turn', 'text', 'mode'],
    ),
    event('turn.activity', { turn: id, activity: nullable }, ['turn', 'activity']),
    event(
      'turn.usage',
      {
        turn: id,
        response: { type: 'integer', minimum: 1 },
        id: string,
        model: string,
        provider: spelled,
        finish: spelled,
        usage: ref('Usage'),
      },
      ['turn', 'usage'],
    ),
    event(
      'turn.ended',
      { turn: id, state: oneOf(without(TURN_STATES, 'streaming')), reason: word, output: {} },
      ['turn', 'state'],
    ),
    event('step.started', { turn: id, step: stepStart }, ['turn', 'step']),
    event(
      'step.ended',
      {
        step: id,
        state: oneOf(without(STEP_STATES, 'running')),
        detail: string,
        reason: word,
        exit: { type: 'integer' },
        files: list(ref('StepFile')),
      },
      ['step', 'state'],
    ),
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
  const root = object(
    { version: { const: 1 }, source: ref('Source'), title: string, events: list(ref('RunEvent')) },
    ['version', 'source', 'events'],
  );
  const defs: Record<string, Schema> = {
    ...DEFS,
    Source: source,
    RunEvent: { ...object({ type: id, at: time }, ['type', 'at']), allOf: events },
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `${ID}record.schema.json`,
    title: 'Acta record',
    description:
      'What an agent did, as events in time order. Folding them gives the run model at any moment. Readers ignore fields and event types they do not know.',
    ...root,
    $defs: used(root, defs),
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

export function vectors(): Record<string, unknown> {
  const forked = fromClaudeCode(readLines(readFileSync(FORKED, 'utf8')).lines, {
    subagents: subagentsBeside(FORKED),
  });
  const a = twin({ folder: '/srv/a/shop', ids: 'a', minute: 1, thoughts: 1, firstDone: 'read' });
  const b = twin({ folder: '/tmp/work/shop', ids: 'b', minute: 7, thoughts: 2, firstDone: 'test' });
  const refused = twin({
    folder: '/tmp/work/shop',
    ids: 'c',
    minute: 3,
    thoughts: 0,
    firstDone: 'read',
    refused: true,
  });
  const out: Record<string, unknown> = {};
  for (const [name, record] of Object.entries({ forked, 'twin-a': a, 'twin-b': b, refused })) {
    out[`${name}.record.json`] = record;
    out[`${name}.canonical.json`] = JSON.parse(canonicalText(canonical(record)));
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = fileURLToPath(new URL('../schema/v1/', import.meta.url));
  writeFileSync(`${folder}run-model.schema.json`, schemaText(runModelSchema()));
  writeFileSync(`${folder}record.schema.json`, schemaText(recordSchema()));
  writeFileSync(`${folder}check.schema.json`, schemaText(checkSchema()));
  writeFileSync(`${folder}canonical.schema.json`, schemaText(canonicalSchema()));
  mkdirSync(`${folder}samples/canonical`, { recursive: true });
  for (const [name, vector] of Object.entries(vectors()))
    writeFileSync(`${folder}samples/canonical/${name}`, `${JSON.stringify(vector, null, 2)}\n`);
  mkdirSync(`${folder}samples`, { recursive: true });
  for (const [name, sample] of Object.entries(samples()))
    writeFileSync(`${folder}samples/${name}`, `${JSON.stringify(sample, null, 2)}\n`);
  process.stdout.write('Wrote the record and run model schemas in schema/v1/, and their samples.\n');
}
