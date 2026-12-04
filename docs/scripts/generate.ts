import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS, EXIT_CODES } from '../../src/cli/usage.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CONTENT = join(ROOT, 'docs/src/content/docs');

interface Since {
  cli: Record<string, string>;
  json: Record<string, string>;
}

export const SINCE = JSON.parse(readFileSync(join(ROOT, 'docs/since.json'), 'utf8')) as Since;

function since(part: 'cli' | 'json', entry: string): string {
  const version = SINCE[part][entry];
  if (!version)
    throw new Error(
      `docs/since.json has no ${part} entry for “${entry}”: add it, as "unreleased" if it is new.`,
    );
  return version;
}

function write(path: string, text: string): void {
  const file = join(CONTENT, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const escape = (text: string): string =>
  text
    .split(/(`[^`]*`)/)
    .map((part) =>
      part.startsWith('`') ? part : part.replace(/[{}]/g, (brace) => `\\${brace}`).replace(/</g, '&lt;'),
    )
    .join('');

function page(
  path: string,
  meta: { title: string; description: string; type: string; source: string },
  body: string[],
): void {
  const up = '../'.repeat(path.split('/').length + 1);
  write(
    path,
    [
      '---',
      `title: ${meta.title}`,
      `description: ${JSON.stringify(meta.description)}`,
      `type: ${meta.type}`,
      'editUrl: false',
      '---',
      '',
      `import DontEditWarning from '${up}components/DontEditWarning.astro';`,
      `import Since from '${up}components/Since.astro';`,
      '',
      `<DontEditWarning source="${meta.source}" />`,
      '',
      ...body,
      '',
    ].join('\n'),
  );
}

export function cliPage(): string[] {
  const lines = [
    'Run `acta` through your package manager, from the folder that holds the file: `pnpm exec acta`, or',
    '`npx --no-install acta`.',
    '',
    '| Exit code | Means |',
    '| --- | --- |',
    ...EXIT_CODES.map((exit) => `| ${exit.code} | ${escape(exit.says)} |`),
    '',
  ];
  for (const command of COMMANDS) {
    const name = `acta ${command.name}`;
    lines.push(`## ${name}`, '', `<Since v="${since('cli', command.name)}" />`, '');
    lines.push(
      'The command takes this form.',
      '',
      '```sh title="Terminal"',
      [name, command.args].filter(Boolean).join(' '),
      '```',
      '',
    );
    lines.push(escape(command.says), '');
    if (command.options.length > 0) {
      lines.push('| Option | Added in | What it does |', '| --- | --- | --- |');
      for (const option of command.options) {
        const flag = `\`${option.flag}${option.value ? ` ${option.value}` : ''}\``;
        lines.push(
          `| ${flag} | <Since v="${since('cli', `${command.name} ${option.flag}`)}" /> | ${escape(option.says)} |`,
        );
      }
      lines.push('');
    }
  }
  return lines;
}

interface Schema {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  oneOf?: Schema[];
  allOf?: { if?: Schema; then?: Schema }[];
  $ref?: string;
  $defs?: Record<string, Schema>;
  description?: string;
  title?: string;
}

function typeOf(schema: Schema): string {
  if (schema.const !== undefined) return `\`${JSON.stringify(schema.const)}\``;
  if (schema.enum) return schema.enum.map((value) => `\`${JSON.stringify(value)}\``).join(', ');
  if (schema.$ref) {
    const name = schema.$ref.split('/').at(-1)!;
    return name === 'RunEvent' ? '[events](#events)' : `[${name}](#${name.toLowerCase()})`;
  }
  if (schema.type === 'array') return `list of ${schema.items ? typeOf(schema.items) : 'values'}`;
  if (schema.oneOf) return schema.oneOf.map(typeOf).join(' or ');
  if (Array.isArray(schema.type)) return schema.type.join(' or ');
  if (schema.properties) return 'object';
  return schema.type ?? 'value';
}

const fieldSince = (key: string, inherited: string): string => SINCE.json[`field ${key}`] ?? inherited;

function rows(schema: Schema, added: string, prefix = ''): string[] {
  return Object.entries(schema.properties ?? {}).flatMap(([key, value]) => {
    const path = `${prefix}${key}`;
    const needed = schema.required?.includes(key) ?? false;
    const own = fieldSince(key, added);
    const row = `| \`${path}\` | ${typeOf(value)} | ${needed ? 'yes' : 'no'} | <Since v="${own}" /> |`;
    return value.properties ? [row, ...rows(value, own, `${path}.`)] : [row];
  });
}

function table(schema: Schema, added: string): string[] {
  return ['| Field | Type | Required | Added in |', '| --- | --- | --- | --- |', ...rows(schema, added), ''];
}

const readSchema = (name: string): Schema =>
  JSON.parse(readFileSync(join(ROOT, 'schema/v1', name), 'utf8')) as Schema;

export function jsonPage(): string[] {
  const model = readSchema('run-model.schema.json');
  const record = readSchema('record.schema.json');
  const lines = [
    'Acta publishes three JSON Schemas, draft 2020-12. Each stands alone: it refers to no other file, so a copy of it',
    'validates on its own, under its `$id`.',
    '',
    '| Schema | `$id` |',
    '| --- | --- |',
    '| Record | [`/schema/v1/record.schema.json`](/schema/v1/record.schema.json) |',
    '| Run model | [`/schema/v1/run-model.schema.json`](/schema/v1/run-model.schema.json) |',
    '| `acta check --json` | [`/schema/v1/check.schema.json`](/schema/v1/check.schema.json) |',
    '',
    'Version 1 only grows: a new optional field or a new event type is a minor release, and a reader ignores what it',
    "doesn't know. A changed shape is a major release and a `schema/v2/`. Samples of each schema sit beside it, in",
    '`schema/v1/samples/`.',
    '',
    '## Record',
    '',
    `<Since v="${since('json', 'record')}" />`,
    '',
    escape(record.description ?? ''),
    '',
    ...table(record, since('json', 'record')),
    '### Source',
    '',
    ...table(record.$defs?.Source ?? {}, since('json', 'record')),
    '### Events',
    '',
    'Every event has a `type` and an `at` time. A reader ignores an event type it doesn’t know, and the reducer ignores',
    'an event for an id it doesn’t know.',
    '',
  ];
  for (const known of record.$defs?.RunEvent?.allOf ?? []) {
    const type = known.if?.properties?.type?.const as string;
    lines.push(`#### \`${type}\``, '', ...table(known.then ?? {}, since('json', 'record')));
  }
  lines.push(
    '## Run model',
    '',
    `<Since v="${since('json', 'run-model')}" />`,
    '',
    escape(model.description ?? ''),
    '',
  );
  lines.push(...table(model, since('json', 'run-model')));
  for (const [name, def] of Object.entries(model.$defs ?? {})) {
    lines.push(`### ${name}`, '');
    if (def.oneOf) {
      lines.push(`One of these shapes, told apart by \`kind\`.`, '');
      for (const shape of def.oneOf)
        lines.push(
          `#### \`${JSON.stringify(shape.properties?.kind?.const)}\``,
          '',
          ...table(shape, since('json', 'run-model')),
        );
    } else if (def.properties) lines.push(...table(def, since('json', 'run-model')));
    else lines.push(`${typeOf(def)}.`, '');
  }
  return lines;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  page(
    'reference/cli.mdx',
    {
      title: 'CLI',
      description:
        'The acta command: record a transcript and check a record, with every option and exit code.',
      type: 'reference',
      source: 'src/cli/usage.ts',
    },
    cliPage(),
  );
  page(
    'reference/json.mdx',
    {
      title: 'JSON contract',
      description:
        'The record and run-model schemas, every event and every field, with the version each arrived in.',
      type: 'reference',
      source: 'scripts/schemas.ts',
    },
    jsonPage(),
  );
  const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8').replace(/^# Changelog\n+/, '');
  write(
    'changelog.md',
    [
      '---',
      'title: Changelog',
      'description: Every version of Acta, newest first.',
      'type: changelog',
      'editUrl: false',
      '---',
      '',
      changelog,
    ].join('\n'),
  );
  mkdirSync(join(ROOT, 'docs/public/schema/v1'), { recursive: true });
  for (const name of ['record.schema.json', 'run-model.schema.json', 'check.schema.json']) {
    copyFileSync(join(ROOT, 'schema/v1', name), join(ROOT, 'docs/public/schema/v1', name));
  }
  process.stdout.write('Wrote the CLI, JSON contract and changelog pages, and served the schemas.\n');
}
