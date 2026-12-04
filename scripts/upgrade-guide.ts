import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const UPGRADE = 'docs/src/content/docs/upgrade/';
const CHANGESET = /^\.changeset\/(?!README)[^/]+\.md$/;
const MAJOR = /^['"]?[^'"\n]+['"]?:\s*major\s*$/m;

export function majorsWithoutGuide(changed: readonly string[], read: (file: string) => string): string[] {
  if (changed.some((file) => file.startsWith(UPGRADE))) return [];
  return changed.filter((file) => CHANGESET.test(file) && MAJOR.test(read(file).split(/^---$/m)[1] ?? ''));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2] ?? 'origin/main';
  const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=AMR', `${base}...HEAD`], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  const missing = majorsWithoutGuide(changed, (file) => readFileSync(join(ROOT, file), 'utf8'));
  if (missing.length > 0) {
    process.stderr.write(
      `${missing.join(', ')} make a major release, and this pull request changes nothing in ${UPGRADE}.\n` +
        'Add an entry to the upgrade guide for that major, as RELEASING.md says.\n',
    );
    process.exit(1);
  }
  process.stdout.write('No major change without its upgrade guide.\n');
}
