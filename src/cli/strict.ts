import { readFileSync } from 'node:fs';
import type { Problem } from './check.ts';

type Schema = {
  $ref?: string;
  type?: string | string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  allOf?: { if?: Schema; then?: Schema }[];
  $defs?: Record<string, Schema>;
};

const RECORD = JSON.parse(
  readFileSync(new URL('../../schema/v1/record.schema.json', import.meta.url), 'utf8'),
) as Schema;

function resolve(schema: Schema): Schema {
  return schema.$ref ? resolve(RECORD.$defs?.[schema.$ref.replace('#/$defs/', '')] ?? {}) : schema;
}

function branch(schema: Schema, value: Record<string, unknown>, key: string): Schema | undefined | null {
  if (!schema.allOf) return undefined;
  for (const known of schema.allOf) {
    const wanted = known.if?.properties?.[key] as { const?: unknown } | undefined;
    if (wanted && wanted.const === value[key]) return known.then;
  }
  return null;
}

function walk(value: unknown, schema: Schema, path: string, found: Problem[]): void {
  const shape = resolve(schema);
  if (Array.isArray(value)) {
    if (shape.items) value.forEach((item, at) => walk(item, shape.items!, `${path}/${at}`, found));
    return;
  }
  if (!value || typeof value !== 'object' || !shape.properties) return;
  const object = value as Record<string, unknown>;
  const discriminator = 'type' in (shape.properties ?? {}) ? 'type' : 'kind';
  const chosen = branch(shape, object, discriminator);
  if (chosen === null) {
    found.push({
      path: path || '/',
      message: `has a ${discriminator} version 1 doesn't know: ${String(object[discriminator])}`,
    });
    return;
  }
  const properties = { ...shape.properties, ...chosen?.properties };
  for (const [key, inner] of Object.entries(object)) {
    const known = properties[key];
    if (!known) found.push({ path: `${path}/${key}`, message: "is a field version 1 doesn't know" });
    else walk(inner, known, `${path}/${key}`, found);
  }
}

export function unknownIn(record: unknown): Problem[] {
  const found: Problem[] = [];
  walk(record, RECORD, '', found);
  return found;
}
