import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fromClaudeCode } from '../src/claude-code/transcript.ts';
import { readLines, subagentsBeside } from '../src/cli/record.ts';
import type { RunRecord } from '../src/record/events.ts';
import { replay } from '../src/record/reduce.ts';
import { canonical, canonicalText } from '../src/canonical/canonical.ts';
import { twin } from '../test/records/twins.ts';
import { tidy } from '../test/records/agent-sdk.ts';
import { exchanges } from '../test/records/messages.ts';
import { host } from '../test/records/host.ts';
import { fromMessages } from '../src/messages/messages.ts';
import { toOtlp } from '../src/otel/export.ts';
import {
  ASK_STATES,
  ASK_WAITING,
  DOC_STATES,
  SECTION_STATES,
  STEP_STATES,
  TODO_STATES,
  TURN_STATES,
} from '../src/record/model.ts';
import {
  type Schema,
  ID,
  string,
  id,
  time,
  oneOf,
  list,
  ref,
  object,
  without,
  used,
  join,
  word,
  told,
  spelled,
  count,
  runFields,
  DEFS,
  askFields,
  answerFields,
  needFields,
  limitFields,
} from './schema-parts.ts';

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
        todos: list(object({ text: string, state: oneOf(TODO_STATES) }, ['text', 'state'])),
        checkpoints: list(
          object({ id, turn: id, files: list(string), restored: { type: 'boolean' } }, ['id']),
        ),
      },
      ['id', 'state', 'turns', 'asks', 'docs'],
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
        answer: object(answerFields, ['by']),
        ...askFields,
        for: ref('Speaker'),
        consequence: string,
        reason: word,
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
            {
              heading: string,
              state: oneOf(SECTION_STATES),
              before: string,
              blocks: list(ref('Block')),
              changedBy: ref('Speaker'),
            },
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
      ...askFields,
      ...needFields,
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
        answer: object(answerFields, ['by']),
        reason: word,
      },
      ['ask', 'state'],
    ),
    event('ask.deferred', { ask: id, until: time }, ['ask']),
    event('ask.resumed', { ask: id }, ['ask']),
    event('ask.reminded', { ask: id, to: ref('Speaker'), by: ref('Speaker') }, ['ask']),
    event('ask.relayed', { ask: id, to: ref('Speaker'), by: ref('Speaker') }, ['ask', 'to']),
    event('doc.set', { doc: ref('Doc') }, ['doc']),
    event('todo.set', { run: id, turn: id, items: list(ref('Todo')) }, ['run', 'items']),
    event('checkpoint', { run: id, turn: id, id, files: list(string) }, ['run', 'id']),
    event('checkpoint.restored', { run: id, checkpoint: id }, ['run', 'checkpoint']),
    event('context.compacted', { run: id, trigger: word, before: count, after: count }, ['run', 'trigger']),
    event('limit.reported', { run: id, ...limitFields }, ['run', 'window']),
    event('session.started', { run: id, session: id, notes: string }, ['run', 'session']),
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
    'record-agent-sdk.json': tidy,
    'run-model-agent-sdk.json': replay(tidy),
    'record-messages.json': fromMessages(exchanges),
    'record-host.json': host,
    'run-model-host.json': replay(host),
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
  for (const [name, record] of Object.entries({
    forked,
    'twin-a': a,
    'twin-b': b,
    refused,
    'agent-sdk': tidy,
    host,
  })) {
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
  mkdirSync(`${folder}samples/otel`, { recursive: true });
  writeFileSync(`${folder}samples/otel/agent-sdk.otlp.json`, `${JSON.stringify(toOtlp(tidy), null, 2)}\n`);
  process.stdout.write('Wrote the record and run model schemas in schema/v1/, and their samples.\n');
}
