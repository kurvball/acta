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

function typeOf(schema: Schema, anchor = ''): string {
  if (schema.const !== undefined) return `\`${JSON.stringify(schema.const)}\``;
  if (schema.enum) return schema.enum.map((value) => `\`${JSON.stringify(value)}\``).join(', ');
  if (schema.$ref) {
    const name = schema.$ref.split('/').at(-1)!;
    return name === 'RunEvent' ? '[events](#events)' : `[${name}](#${anchor}${name.toLowerCase()})`;
  }
  if (schema.type === 'array') return `list of ${schema.items ? typeOf(schema.items, anchor) : 'values'}`;
  if (schema.oneOf) return schema.oneOf.map((each) => typeOf(each, anchor)).join(' or ');
  if (Array.isArray(schema.type)) return schema.type.join(' or ');
  if (schema.properties) return 'object';
  return schema.type ?? 'value';
}

interface Place {
  name: string;
  added: string;
  anchor?: string;
}

const sinceOr = (key: string, inherited: string): string => SINCE.json[key] ?? inherited;

function rows(schema: Schema, place: Place, prefix = ''): string[] {
  return Object.entries(schema.properties ?? {}).flatMap(([key, value]) => {
    const path = `${prefix}${key}`;
    const needed = schema.required?.includes(key) ?? false;
    const own = sinceOr(`field ${place.name}.${path}`, place.added);
    const type = typeOf(value, place.anchor);
    const row = `| \`${path}\` | ${type} | ${needed ? 'yes' : 'no'} | <Since v="${own}" /> |`;
    return value.properties ? [row, ...rows(value, { ...place, added: own }, `${path}.`)] : [row];
  });
}

function table(schema: Schema, place: Place): string[] {
  return ['| Field | Type | Required | Added in |', '| --- | --- | --- | --- |', ...rows(schema, place), ''];
}

function defs(schema: Schema, part: string, added: string, anchor = '', heading = ''): string[] {
  const lines: string[] = [];
  for (const [name, def] of Object.entries(schema.$defs ?? {})) {
    const own = sinceOr(`def ${part}.${name}`, added);
    lines.push(`### ${heading}${name}`, '');
    if (own !== added) lines.push(`<Since v="${own}" />`, '');
    const place = { name: `${part}.${name}`, added: own, anchor };
    if (def.oneOf) {
      lines.push(`One of these shapes, told apart by \`kind\`.`, '');
      for (const shape of def.oneOf)
        lines.push(`#### \`${JSON.stringify(shape.properties?.kind?.const)}\``, '', ...table(shape, place));
    } else if (def.properties) lines.push(...table(def, place));
    else lines.push(`${typeOf(def, anchor)}.`, '');
  }
  return lines;
}

const readSchema = (name: string): Schema =>
  JSON.parse(readFileSync(join(ROOT, 'schema/v1', name), 'utf8')) as Schema;

export function jsonPage(): string[] {
  const model = readSchema('run-model.schema.json');
  const record = readSchema('record.schema.json');
  const canonical = readSchema('canonical.schema.json');
  const lines = [
    'Acta publishes four JSON Schemas, draft 2020-12. Each stands alone: it refers to no other file, so a copy of it',
    'validates on its own, under its `$id`.',
    '',
    '| Schema | `$id` |',
    '| --- | --- |',
    '| Record | [`/schema/v1/record.schema.json`](/schema/v1/record.schema.json) |',
    '| Run model | [`/schema/v1/run-model.schema.json`](/schema/v1/run-model.schema.json) |',
    '| Canonical form | [`/schema/v1/canonical.schema.json`](/schema/v1/canonical.schema.json) |',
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
    ...table(record, { name: 'record', added: since('json', 'record') }),
    '### Source',
    '',
    ...table(record.$defs?.Source ?? {}, { name: 'record.Source', added: since('json', 'record') }),
    '### Events',
    '',
    'Every event has a `type` and an `at` time. A reader ignores an event type it doesn’t know, and the reducer ignores',
    'an event for an id it doesn’t know.',
    '',
  ];
  for (const known of record.$defs?.RunEvent?.allOf ?? []) {
    const type = known.if?.properties?.type?.const as string;
    const added = sinceOr(`event ${type}`, since('json', 'record'));
    lines.push(`#### \`${type}\``, '');
    if (added !== since('json', 'record')) lines.push(`<Since v="${added}" />`, '');
    lines.push(...table(known.then ?? {}, { name: type, added }));
  }
  lines.push(
    '## Run model',
    '',
    `<Since v="${since('json', 'run-model')}" />`,
    '',
    escape(model.description ?? ''),
    '',
  );
  lines.push(...table(model, { name: 'run-model', added: since('json', 'run-model') }));
  lines.push(...defs(model, 'run-model', since('json', 'run-model')));
  const added = since('json', 'canonical');
  lines.push(
    '## Canonical form',
    '',
    `<Since v="${added}" />`,
    '',
    escape(canonical.description ?? ''),
    'The [canonical algorithm](/reference/canonical/) says how a record becomes it.',
    '',
    ...table(canonical, { name: 'canonical', added, anchor: 'canonical-' }),
    ...defs(canonical, 'canonical', added, 'canonical-', 'Canonical '),
  );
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
  for (const name of [
    'record.schema.json',
    'run-model.schema.json',
    'canonical.schema.json',
    'check.schema.json',
  ]) {
    copyFileSync(join(ROOT, 'schema/v1', name), join(ROOT, 'docs/public/schema/v1', name));
  }
  copyFileSync(join(ROOT, 'skill/acta/SKILL.md'), join(ROOT, 'docs/public/SKILL.md'));
  process.stdout.write(
    'Wrote the CLI, JSON contract and changelog pages, and served the schemas and the skill.\n',
  );
}
