import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`../schema/v1/${name}`, import.meta.url), 'utf8')) as object;

const ajv = new Ajv2020({ allErrors: true, strict: true, validateFormats: false });
ajv.addSchema(read('run-model.schema.json'));
ajv.addSchema(read('record.schema.json'));
ajv.addSchema(read('canonical.schema.json'));

export const validRecord = ajv.getSchema('https://acta.kurvball.ca/schema/v1/record.schema.json')!;
export const validCanonical = ajv.getSchema('https://acta.kurvball.ca/schema/v1/canonical.schema.json')!;
export const validModel = ajv.getSchema('https://acta.kurvball.ca/schema/v1/run-model.schema.json')!;
export const errorsOf = (check: { errors?: unknown }) => JSON.stringify(check.errors, null, 2);
