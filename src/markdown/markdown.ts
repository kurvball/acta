import type { Block, Doc, Section, Speaker } from '../record/model.ts';

export function headingOf(raw: string): { level: 1 | 2; text: string } | null {
  const line = raw.replace(/^ {1,3}/, '');
  const level =
    line.startsWith('## ') || line.startsWith('##\t')
      ? 2
      : line.startsWith('# ') || line.startsWith('#\t')
        ? 1
        : 0;
  if (level === 0) return null;
  let text = line.slice(level + 1).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end -= 1;
  if (end < text.length && (end === 0 || text[end - 1] === ' ' || text[end - 1] === '\t'))
    text = text.slice(0, end).trim();
  return text === '' ? null : { level: level as 1 | 2, text };
}
const FENCE = /^\s*(`{3,}|~{3,})/;

const slug = (heading: string, taken: Set<string>): string => {
  const base =
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'section';
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
};

export function docFromMarkdown(
  id: string,
  markdown: string,
  fallbackTitle: string,
  previous?: Doc,
  by?: Speaker,
): Doc {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  let fence: string | null = null;
  const parts: { heading: string; lines: string[] }[] = [{ heading: '', lines: [] }];
  for (const line of lines) {
    const opening = FENCE.exec(line)?.[1];
    if (opening && (fence === null || opening.startsWith(fence))) fence = fence === null ? opening : null;
    const heading = fence === null ? headingOf(line) : null;
    if (heading?.level === 1 && title === '') title = heading.text;
    else if (heading?.level === 2) parts.push({ heading: heading.text, lines: [] });
    else parts.at(-1)!.lines.push(line);
  }
  const taken = new Set<string>();
  const before = new Map(previous?.sections.map((section) => [section.id, section]));
  const sections: Section[] = parts
    .map((part) => ({ heading: part.heading, text: part.lines.join('\n').trim() }))
    .filter((part) => part.heading !== '' || part.text !== '')
    .map((part) => {
      const sectionId = part.heading === '' ? slug('opening', taken) : slug(part.heading, taken);
      const old = before.get(sectionId);
      const oldText = old?.blocks.map((block) => (block.kind === 'text' ? block.text : '')).join('\n\n');
      const section: Section = {
        id: sectionId,
        heading: part.heading,
        state: 'ready',
        blocks: [{ kind: 'text', text: part.text }],
      };
      if (previous && oldText !== part.text) {
        section.state = 'changed';
        if (oldText !== undefined) section.before = oldText;
        if (by) section.changedBy = by;
      }
      return section;
    });
  return { id, title: title || fallbackTitle, state: 'ready', sections };
}

const quoted = (text: string): string =>
  text
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');

const fenceFor = (code: string): string => {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
};

function blockMarkdown(block: Block): string {
  switch (block.kind) {
    case 'text':
      return block.text;
    case 'callout':
      return quoted(
        [`[!${block.tone.toUpperCase()}]`, block.title ? `**${block.title}**` : '', block.text]
          .filter(Boolean)
          .join('\n'),
      );
    case 'quote':
      return quoted(block.source ? `${block.text}\n\n— ${block.source}` : block.text);
    case 'figure':
      return [block.src ? `![${block.alt}](${block.src})` : block.alt, block.caption && `*${block.caption}*`]
        .filter(Boolean)
        .join('\n\n');
    case 'files':
      return block.files.map((file) => `- ${file.change}: \`${file.path}\``).join('\n');
    case 'code': {
      const fence = fenceFor(block.code);
      return `${fence}${block.language ?? ''}\n${block.code}\n${fence}`;
    }
    default:
      return '';
  }
}

export function markdownFromDoc(doc: Doc): string {
  return [
    `# ${doc.title}`,
    ...doc.sections.map((section) =>
      [section.heading && `## ${section.heading}`, ...section.blocks.map(blockMarkdown)]
        .filter(Boolean)
        .join('\n\n'),
    ),
  ]
    .filter(Boolean)
    .join('\n\n');
}
