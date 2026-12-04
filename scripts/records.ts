import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../src/cli/check.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = 'test/fixtures/';

const SPOKEN = new Set(['user', 'assistant', 'result']);

export function readsAsTranscript(text: string): boolean {
  if (text.includes('\0')) return false;
  return text.split('\n').some((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.includes('ession')) return false;
    try {
      const value = JSON.parse(trimmed) as Record<string, unknown>;
      const session = typeof value.sessionId === 'string' || typeof value.session_id === 'string';
      return typeof value === 'object' && value !== null && session && SPOKEN.has(String(value.type));
    } catch {
      return false;
    }
  });
}

export function readsAsRecord(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).version === 1 &&
    Array.isArray((value as Record<string, unknown>).events)
  );
}

export function problemsIn(files: string[], read: (file: string) => string): string[] {
  const found: string[] = [];
  for (const file of files) {
    const text = read(file);
    if (!file.startsWith(FIXTURES) && readsAsTranscript(text))
      found.push(
        `${file} reads as a transcript. Real transcripts are never committed; fixtures live in ${FIXTURES}.`,
      );
    if (!file.endsWith('.json')) continue;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      continue;
    }
    if (!readsAsRecord(value)) continue;
    for (const problem of check(value).problems)
      found.push(`${file}${problem.path === '/' ? '' : ` at ${problem.path}`}: ${problem.message}.`);
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file !== '' && !/\.(png|jpe?g|gif|ico|woff2?|tgz|gz|zip|pdf)$/i.test(file));
  const found = problemsIn(files, (file) => readFileSync(join(ROOT, file), 'utf8'));
  if (found.length > 0) {
    process.stderr.write(
      `${found.join('\n')}\n\n${found.length} problem(s) in the committed records and transcripts.\n`,
    );
    process.exit(1);
  }
  process.stdout.write(
    `Every committed record passes acta check, and no transcript sits outside ${FIXTURES}.\n`,
  );
}
