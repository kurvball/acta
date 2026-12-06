import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const SAMPLES = fileURLToPath(new URL('../samples/', import.meta.url));
const PAGES = fileURLToPath(new URL('../src/content/docs/', import.meta.url));

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesIn(join(folder, entry.name)) : [join(folder, entry.name)],
  );

describe('the docs samples', () => {
  it('are each shown on a page', () => {
    const pages = filesIn(PAGES)
      .filter((file) => file.endsWith('.mdx'))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    const unshown = filesIn(SAMPLES)
      .map((file) => relative(SAMPLES, file).split(sep).join('/'))
      .filter((sample) => !pages.includes(`samples/${sample}?raw`));
    expect(unshown).toEqual([]);
  });

  it('replay.ts prints what the record page says it prints', async () => {
    const said = vi.spyOn(console, 'log').mockImplementation(() => {});
    await import('../samples/concepts/replay.ts');
    expect(said.mock.calls).toEqual([['streaming', 'running', '""']]);
    said.mockRestore();
  });
});
