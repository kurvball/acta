import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { replay } from '../record/reduce.ts';
import { scrubJson, scrubText } from '../scrub/scrub.ts';
import type { RunRecord } from '../record/events.ts';
import { unknownIn } from './strict.ts';
import { isTime } from '../record/time.ts';

export interface Problem {
  path: string;
  message: string;
}

export interface Checked {
  ok: boolean;
  problems: Problem[];
}

const schemaAt = (name: string): object =>
  JSON.parse(readFileSync(new URL(`../../schema/v1/${name}`, import.meta.url), 'utf8')) as object;

let validate: ReturnType<Ajv2020['compile']> | undefined;

function validator(): ReturnType<Ajv2020['compile']> {
  validate ??= new Ajv2020({ allErrors: true, strict: false, validateFormats: false }).compile(
    schemaAt('record.schema.json'),
  );
  return validate;
}

function changedPaths(before: unknown, after: unknown, path: string, found: string[]): void {
  if (typeof before === 'string') {
    if (before !== after) found.push(path);
    return;
  }
  if (Array.isArray(before)) {
    before.forEach((item, at) => changedPaths(item, (after as unknown[])[at], `${path}/${at}`, found));
    return;
  }
  if (before && typeof before === 'object') {
    for (const [key, value] of Object.entries(before))
      changedPaths(value, (after as Record<string, unknown>)[key], `${path}/${key}`, found);
  }
}

const TIMES: Record<string, string[][]> = {
  'ask.opened': [['ask', 'goesAhead']],
  'ask.deferred': [['until']],
  'limit.reported': [['resets']],
};

const NOT_TIME = 'is not a date and time such as 2026-01-15T12:00:00Z';

function badTimes(value: unknown): Problem[] {
  const events = (value as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) return [];
  return events.flatMap((event, at) => {
    const fields = (event ?? {}) as Record<string, unknown>;
    const found = isTime(fields.at) ? [] : [{ path: `/events/${at}/at`, message: NOT_TIME }];
    for (const path of TIMES[String(fields.type)] ?? []) {
      const inner = path.reduce<unknown>(
        (into, key) =>
          into && typeof into === 'object' ? (into as Record<string, unknown>)[key] : undefined,
        fields,
      );
      if (inner !== undefined && !isTime(inner))
        found.push({ path: `/events/${at}/${path.join('/')}`, message: NOT_TIME });
    }
    return found;
  });
}

const NO_SOURCE: Problem = {
  path: '/source',
  message: 'is missing: a record names its source, such as {"kind":"hand"}',
};

export function check(value: unknown, options: { strict?: boolean } = {}): Checked {
  const problems: Problem[] = [];
  const valid = validator();
  if (!valid(value)) {
    for (const error of valid.errors ?? []) {
      const missing = error.keyword === 'required' && error.params.missingProperty === 'source';
      problems.push(
        missing && error.instancePath === ''
          ? NO_SOURCE
          : { path: error.instancePath || '/', message: error.message ?? 'is not valid' },
      );
    }
  }
  problems.push(...badTimes(value));
  if (options.strict) problems.push(...unknownIn(value));
  const scrubbed: string[] = [];
  changedPaths(value, scrubJson(value), '', scrubbed);
  for (const path of scrubbed)
    problems.push({
      path,
      message: 'holds what scrubbing removes: a home folder, an email address or a secret',
    });
  if (problems.length === 0) {
    for (const turn of replay(value as RunRecord).turns) {
      if (scrubText(turn.text) !== turn.text)
        problems.push({
          path: `turn ${turn.id}`,
          message: 'its text, put together, holds what scrubbing removes',
        });
    }
  }
  return { ok: problems.length === 0, problems: dedupe(problems) };
}

const dedupe = (problems: Problem[]): Problem[] => {
  const seen = new Set<string>();
  return problems.filter((problem) => {
    const key = `${problem.path} ${problem.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
