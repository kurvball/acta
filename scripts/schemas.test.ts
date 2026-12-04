import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { errorsOf, validModel, validRecord } from '../test/schema.ts';
import { checkSchema, recordSchema, runModelSchema, samples, schemaText } from './schemas.ts';

const committed = (name: string) => readFileSync(new URL(`../schema/v1/${name}`, import.meta.url), 'utf8');
const SAMPLES = new URL('../schema/v1/samples/', import.meta.url);

const refsIn = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(refsIn)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([key, inner]) =>
          key === '$ref' && typeof inner === 'string' ? [inner] : refsIn(inner),
        )
      : [];

describe('the schemas', () => {
  it('match the model: run `pnpm schemas` after changing it', () => {
    expect(committed('run-model.schema.json')).toBe(schemaText(runModelSchema()));
    expect(committed('record.schema.json')).toBe(schemaText(recordSchema()));
    expect(committed('check.schema.json')).toBe(schemaText(checkSchema()));
  });

  it('each stand alone and stay open', () => {
    for (const schema of [recordSchema(), runModelSchema(), checkSchema()]) {
      expect(refsIn(schema).filter((ref) => !ref.startsWith('#/'))).toEqual([]);
      expect(JSON.stringify(schema)).not.toContain('additionalProperties');
    }
  });

  it('keep their samples up to date', () => {
    for (const [name, sample] of Object.entries(samples()))
      expect(readFileSync(new URL(name, SAMPLES), 'utf8'), name).toBe(`${JSON.stringify(sample, null, 2)}\n`);
  });

  it('take every sample', () => {
    const names = readdirSync(SAMPLES).filter((name) => name.endsWith('.json'));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const sample = JSON.parse(readFileSync(new URL(name, SAMPLES), 'utf8')) as unknown;
      const valid = name.startsWith('run-model') ? validModel : validRecord;
      expect(valid(sample), `${name}: ${errorsOf(valid)}`).toBe(true);
    }
  });

  it('let unknown fields and event types through, and hold known events to their shape', () => {
    const record = (events: unknown[]) => ({ version: 1, source: { kind: 'hand' }, events });
    const at = '2026-01-15T12:00:00Z';
    expect(
      validRecord(record([{ type: 'run.started', at, run: { id: 'r', title: 'T', later: 1 }, more: true }])),
    ).toBe(true);
    expect(validRecord(record([{ type: 'something.new', at, anything: [1, 2] }]))).toBe(true);
    expect(validRecord(record([{ type: 'run.started', at, run: { title: 'No id' } }]))).toBe(false);
    expect(validRecord(record([{ at }]))).toBe(false);
    expect(validRecord({ version: 1, events: [] })).toBe(false);
    const doc = (blocks: unknown[]) =>
      record([
        { type: 'doc.set', at, doc: { id: 'd', title: 'D', sections: [{ id: 's', heading: 'S', blocks }] } },
      ]);
    expect(validRecord(doc([{ kind: 'table', rows: [] }]))).toBe(true);
    expect(validRecord(doc([{ kind: 'text' }]))).toBe(false);
  });

  it('carry only the definitions they use', () => {
    for (const schema of [recordSchema(), runModelSchema()]) {
      const defs = Object.keys((schema.$defs ?? {}) as object);
      const text = JSON.stringify(schema);
      expect(defs.filter((name) => !text.includes(`"#/$defs/${name}"`))).toEqual([]);
    }
  });
});
