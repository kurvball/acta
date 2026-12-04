import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../src/cli/check.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = 'test/fixtures/';

export function readsAsTranscript(text: string): boolean {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) return false;
  return lines.slice(0, 20).some((line) => {
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      return (
        typeof value === 'object' &&
        value !== null &&
        typeof value.sessionId === 'string' &&
        (value.type === 'user' || value.type === 'assistant')
      );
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
    .filter((file) => file.endsWith('.json') || file.endsWith('.jsonl'));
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
