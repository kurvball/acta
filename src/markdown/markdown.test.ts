import { describe, expect, it } from 'vitest';
import { docFromMarkdown, headingOf, markdownFromDoc } from './markdown.ts';

describe('docFromMarkdown', () => {
  it('takes the first heading as the title and each second-level heading as a section', () => {
    const doc = docFromMarkdown(
      'notes.md',
      '# Notes\n\nOpening words.\n\n## One\n\nFirst.\n\n```md\n## not a heading\n```\n\n## One\n\nAgain.',
      'notes.md',
    );
    expect(doc.title).toBe('Notes');
    expect(doc.sections.map((section) => [section.id, section.heading])).toEqual([
      ['opening', ''],
      ['one', 'One'],
      ['one-2', 'One'],
    ]);
    expect(docFromMarkdown('a.md', 'No heading.', 'a.md').title).toBe('a.md');
  });

  it('marks a section changed against the version before, and keeps its text before', () => {
    const before = docFromMarkdown('n.md', '# N\n\n## A\n\nOld.\n\n## B\n\nSame.', 'n.md');
    const after = docFromMarkdown(
      'n.md',
      '# N\n\n## A\n\nNew.\n\n## B\n\nSame.\n\n## C\n\nAdded.',
      'n.md',
      before,
    );
    expect(after.sections.map((section) => [section.id, section.state, section.before])).toEqual([
      ['a', 'changed', 'Old.'],
      ['b', 'ready', undefined],
      ['c', 'changed', undefined],
    ]);
    expect(after.sections.every((section) => section.changedBy === undefined)).toBe(true);
    const robin = { kind: 'person' as const, name: 'Robin' };
    const corrected = docFromMarkdown('n.md', '# N\n\n## A\n\nOld.\n\n## B\n\nFixed.', 'n.md', before, robin);
    expect(corrected.sections.map((section) => section.changedBy)).toEqual([undefined, robin]);
  });
});

describe('headingOf', () => {
  it('reads the first two heading levels, closing hashes dropped', () => {
    expect(headingOf('# Release 2.4 #')).toEqual({ level: 1, text: 'Release 2.4' });
    expect(headingOf('##  Fixed  ')).toEqual({ level: 2, text: 'Fixed' });
    expect(headingOf('## C#')).toEqual({ level: 2, text: 'C#' });
    expect(headingOf('   ## Indented')).toEqual({ level: 2, text: 'Indented' });
    expect([headingOf('### Deeper'), headingOf('#hashtag'), headingOf('## ')]).toEqual([null, null, null]);
  });

  it('stays fast on a huge heading line', () => {
    const start = performance.now();
    docFromMarkdown('x.md', `## ${'a   '.repeat(10_000)}b`, 'x.md');
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('markdownFromDoc', () => {
  it('writes every block, with a fence long enough for the code', () => {
    const doc = {
      id: 'd',
      title: 'Findings',
      sections: [
        {
          id: 's',
          heading: 'The answer',
          blocks: [
            { kind: 'callout' as const, tone: 'warning' as const, text: 'Saved baskets keep old totals.' },
            { kind: 'quote' as const, text: 'Never retries.', source: 'Read the invoice', run: 'invoice' },
            { kind: 'code' as const, code: 'a ``` b', language: 'ts' },
            { kind: 'files' as const, files: [{ path: 'apps/web/total.ts', change: 'changed' as const }] },
            { kind: 'figure' as const, alt: 'Totals', src: '/figures/totals.svg', caption: 'Three baskets.' },
          ],
        },
      ],
    };
    expect(markdownFromDoc(doc)).toBe(
      [
        '# Findings',
        '## The answer',
        '> [!WARNING]\n> Saved baskets keep old totals.',
        '> Never retries.\n>\n> — Read the invoice',
        '````ts\na ``` b\n````',
        '- changed: `apps/web/total.ts`',
        '![Totals](/figures/totals.svg)\n\n*Three baskets.*',
      ].join('\n\n'),
    );
  });
});
