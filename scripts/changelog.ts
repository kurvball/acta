import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION_HEADING = /^## (\d+\.\d+\.\d+(?:-[\w.]+)?)$/;
const HEADING = /^## /;
const DATED = /^_Released \d{4}-\d{2}-\d{2}\._$/;

export interface Tidied {
  text: string;
  moved: string[];
}

function isIntro(line: string): boolean {
  return line.trim() !== '' && !/^\s/.test(line) && !line.startsWith('#') && !line.startsWith('-');
}

function placed(lines: string[]): string[] {
  const title = lines[0] ?? '# Changelog';
  const rest = lines.slice(1);
  const intro = rest.findIndex(isIntro);
  const later = rest.findIndex((line, i) => i > intro && HEADING.test(line));
  if (intro === -1 || !rest.slice(0, intro).some((line) => VERSION_HEADING.test(line))) return lines;
  const firstOld = later === -1 ? rest.length : later;
  const trim = (block: string[]) => block.join('\n').trim();
  const blocks = [trim(rest.slice(intro, firstOld)), trim(rest.slice(0, intro)), trim(rest.slice(firstOld))];
  return [title, '', ...blocks.filter(Boolean).join('\n\n').split('\n')];
}

const COMMIT = /^- [0-9a-f]{7,40}: /;

function cleaned(lines: string[]): string[] {
  let ours = false;
  return lines.map((line) => {
    if (HEADING.test(line)) ours = VERSION_HEADING.test(line);
    if (!ours) return line;
    return /^\s+$/.test(line) ? '' : line.replace(COMMIT, '- ');
  });
}

const ANNOUNCE =
  /(?:\n[ \t]*)?\n[ \t]*(`{3,}|~{3,})[ \t]*announce[^\n]*\n[\s\S]*?\n[ \t]*\1[`~]*[ \t]*(?=\n|$)/g;

export function tidyChangelog(text: string, today: string): Tidied {
  const lines = cleaned(placed(text.replace(ANNOUNCE, '').replace(/\n+$/, '').split('\n')));
  const moved: string[] = [];
  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    const version = VERSION_HEADING.exec(line)?.[1];
    if (!version) return;
    const next = lines.slice(i + 1).find((later) => later.trim() !== '');
    if (next && DATED.test(next)) return;
    moved.push(version);
    out.push('', `_Released ${today}._`);
  });
  const tidied = `${out.join('\n')}\n`;
  return { text: moved.length > 0 || tidied !== `${text.replace(/\n+$/, '')}\n` ? tidied : text, moved };
}

function pagesIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return pagesIn(path);
    return entry.name.endsWith('.mdx') ? [path] : [];
  });
}

export function stampUnreleased(docs: string, version: string): string[] {
  const stamped: string[] = [];
  const sinceFile = join(docs, 'since.json');
  if (existsSync(sinceFile)) {
    const text = readFileSync(sinceFile, 'utf8');
    const next = text.replaceAll('"unreleased"', `"${version}"`);
    if (next !== text) {
      writeFileSync(sinceFile, next);
      stamped.push(sinceFile);
    }
  }
  for (const page of pagesIn(join(docs, 'src', 'content', 'docs'))) {
    const text = readFileSync(page, 'utf8');
    const next = text.replaceAll('<Since v="unreleased"', `<Since v="${version}"`);
    if (next !== text) {
      writeFileSync(page, next);
      stamped.push(page);
    }
  }
  return stamped;
}

export function changelogSection(text: string, version: string): string | null {
  const lines = text.split('\n');
  const start = lines.findIndex(
    (line) => line === `## [${version}]` || line.startsWith(`## [${version}] `) || line === `## ${version}`,
  );
  if (start === -1) return null;
  const end = lines.findIndex((line, i) => i > start && HEADING.test(line));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((line) => !DATED.test(line))
    .join('\n')
    .trim();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
  const today = new Date().toISOString().slice(0, 10);
  const tidied = tidyChangelog(readFileSync(file, 'utf8'), today);
  writeFileSync(file, tidied.text);
  process.stdout.write(
    tidied.moved.length > 0
      ? `CHANGELOG.md: ${tidied.moved.join(', ')} dated ${today}, below the introduction.\n`
      : 'CHANGELOG.md: nothing new to place.\n',
  );
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const stamped = stampUnreleased(fileURLToPath(new URL('../docs/', import.meta.url)), version);
  process.stdout.write(
    stamped.length > 0
      ? `Added in: unreleased is now ${version} in ${stamped.length} docs file(s).\n`
      : 'No docs entry was unreleased.\n',
  );
}
