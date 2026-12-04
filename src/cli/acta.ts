#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { canonical, canonicalText } from '../canonical/canonical.ts';
import { toOtlp } from '../otel/export.ts';
import { fromOtlp } from '../otel/import.ts';
import type { Otlp } from '../otel/otlp.ts';
import type { RunRecord } from '../record/events.ts';
import { check } from './check.ts';
import { serve } from './mcp.ts';
import { record, summary } from './record.ts';
import { usage } from './usage.ts';

export interface Said {
  code: number;
  out: string;
  err: string;
}

export const USAGE = usage();

const version = (): string =>
  (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string })
    .version;

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

function recordCommand(rest: string[]): Said {
  const title = option(rest, '--title');
  const known = new Set(['--title', '--details', '--compact']);
  const unknown = rest.find((arg, i) => arg.startsWith('--') && !known.has(arg) && rest[i - 1] !== '--title');
  if (unknown) return { code: 2, out: '', err: `acta record has no option ${unknown}.\n\n${USAGE}\n` };
  if (rest.includes('--title') && (title === undefined || title.startsWith('--'))) {
    return { code: 2, out: '', err: '--title needs words after it.\n' };
  }
  const file = rest.find((arg, i) => !arg.startsWith('--') && rest[i - 1] !== '--title');
  if (!file) return { code: 2, out: '', err: `acta record needs a transcript file.\n\n${USAGE}\n` };
  if (!existsSync(file)) return { code: 1, out: '', err: `${file} doesn't exist.\n` };
  try {
    const done = record(file, title, rest.includes('--details'));
    const json = rest.includes('--compact')
      ? JSON.stringify(done.record)
      : JSON.stringify(done.record, null, 2);
    return { code: 0, out: `${json}\n`, err: summary(file, done) };
  } catch (error) {
    return { code: 1, out: '', err: `${error instanceof Error ? error.message : String(error)}\n` };
  }
}

function readRecord(file: string): { value?: unknown; said?: Said } {
  if (!existsSync(file)) return { said: { code: 1, out: '', err: `${file} doesn't exist.\n` } };
  try {
    return { value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch {
    return { said: { code: 1, out: '', err: `${file} isn't JSON.\n` } };
  }
}

function canonicalCommand(rest: string[]): Said {
  const unknown = rest.find((arg) => arg.startsWith('--') && arg !== '--json');
  if (unknown) return { code: 2, out: '', err: `acta canonical has no option ${unknown}.\n\n${USAGE}\n` };
  const file = rest.find((arg) => !arg.startsWith('--'));
  if (!file) return { code: 2, out: '', err: `acta canonical needs a record file.\n\n${USAGE}\n` };
  const read = readRecord(file);
  if (read.said) return read.said;
  const result = check(read.value);
  if (result.problems.some((problem) => problem.path !== '/source'))
    return { code: 1, out: '', err: `${file} fails acta check; check it first.\n` };
  const form = JSON.parse(canonicalText(canonical(read.value as RunRecord))) as unknown;
  const json = rest.includes('--json') ? JSON.stringify(form) : JSON.stringify(form, null, 2);
  return { code: 0, out: `${json}\n`, err: '' };
}

function checkCommand(rest: string[]): Said {
  const unknown = rest.find((arg) => arg.startsWith('--') && arg !== '--json' && arg !== '--strict');
  if (unknown) return { code: 2, out: '', err: `acta check has no option ${unknown}.\n\n${USAGE}\n` };
  const file = rest.find((arg) => !arg.startsWith('--'));
  if (!file) return { code: 2, out: '', err: `acta check needs a record file.\n\n${USAGE}\n` };
  const read = readRecord(file);
  if (read.said) return read.said;
  const result = check(read.value, { strict: rest.includes('--strict') });
  if (rest.includes('--json'))
    return { code: result.ok ? 0 : 1, out: `${JSON.stringify(result)}\n`, err: '' };
  if (result.ok)
    return { code: 0, out: `${file} passes: the schema takes it, and scrubbing changes nothing.\n`, err: '' };
  const lines = result.problems.map(
    (problem) => `${file}${problem.path === '/' ? '' : ` at ${problem.path}`}: ${problem.message}.`,
  );
  return { code: 1, out: '', err: `${lines.join('\n')}\n` };
}

const printed = (value: unknown, compact: boolean): string =>
  `${compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)}\n`;

function otelCommand(rest: string[]): Said {
  const [what, ...args] = rest;
  const allowed = what === 'export' ? ['--content', '--compact'] : ['--compact'];
  if (what !== 'export' && what !== 'import')
    return { code: 2, out: '', err: `acta otel needs export or import.\n\n${USAGE}\n` };
  const unknown = args.find((arg) => arg.startsWith('--') && !allowed.includes(arg));
  if (unknown) return { code: 2, out: '', err: `acta otel ${what} has no option ${unknown}.\n\n${USAGE}\n` };
  const file = args.find((arg) => !arg.startsWith('--'));
  if (!file) return { code: 2, out: '', err: `acta otel ${what} needs a file.\n\n${USAGE}\n` };
  const read = readRecord(file);
  if (read.said) return read.said;
  const compact = args.includes('--compact');
  if (what === 'import') {
    const spans = read.value as Partial<Otlp> | null;
    if (!spans || !Array.isArray(spans.resourceSpans))
      return { code: 1, out: '', err: `${file} holds no OTLP/JSON spans.\n` };
    return { code: 0, out: printed(fromOtlp(spans as Otlp), compact), err: '' };
  }
  const result = check(read.value);
  if (result.problems.some((problem) => problem.path !== '/source'))
    return { code: 1, out: '', err: `${file} fails acta check; check it first.\n` };
  return {
    code: 0,
    out: printed(toOtlp(read.value as RunRecord, { content: args.includes('--content') }), compact),
    err: '',
  };
}

export function main(args: string[]): Said {
  const [command, ...rest] = args;
  if (command === undefined || command === 'help' || command === '--help')
    return { code: command ? 0 : 2, out: `${USAGE}\n`, err: '' };
  if (command === '--version') return { code: 0, out: `${version()}\n`, err: '' };
  if (command === 'record') return recordCommand(rest);
  if (command === 'check') return checkCommand(rest);
  if (command === 'canonical') return canonicalCommand(rest);
  if (command === 'otel') return otelCommand(rest);
  if (command === 'mcp' && (rest.includes('--help') || rest.includes('help')))
    return { code: 0, out: `${USAGE}\n`, err: '' };
  if (command === 'mcp')
    return { code: 2, out: '', err: 'acta mcp serves MCP on stdio: an MCP client starts it.\n' };
  return { code: 2, out: '', err: `acta has no command “${command}”.\n\n${USAGE}\n` };
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv[2] === 'mcp' && process.argv.length === 3) serve(version(), main);
  else {
    const said = main(process.argv.slice(2));
    process.stdout.write(said.out);
    process.stderr.write(said.err);
    process.exitCode = said.code;
  }
}
