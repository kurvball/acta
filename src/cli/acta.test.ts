import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main, USAGE } from './acta.ts';

const forked = 'test/fixtures/transcripts/forked/session.jsonl';

describe('acta', () => {
  it('prints its usage, its version, and refuses what it doesn’t know', () => {
    expect(main(['help'])).toEqual({ code: 0, out: `${USAGE}\n`, err: '' });
    expect(main([]).code).toBe(2);
    expect(main(['--version']).out).toMatch(/^\d+\.\d+\.\d+\n$/);
    expect(main(['replay'])).toMatchObject({
      code: 2,
      err: expect.stringContaining('acta has no command “replay”'),
    });
    expect(main(['record', forked, '--loud'])).toMatchObject({
      code: 2,
      err: expect.stringContaining('no option --loud'),
    });
    expect(main(['record'])).toMatchObject({ code: 2, err: expect.stringContaining('needs a transcript') });
    expect(main(['record', forked, '--title'])).toMatchObject({ code: 2 });
    expect(main(['record', 'nowhere.jsonl'])).toEqual({
      code: 1,
      out: '',
      err: "nowhere.jsonl doesn't exist.\n",
    });
    expect(main(['record', 'README.md'])).toMatchObject({
      code: 1,
      err: expect.stringContaining('holds no JSON lines'),
    });
  });

  it('records a transcript and its sub-agents, scrubbed, and says what it did', () => {
    const said = main(['record', forked, '--title', 'Two checkouts', '--compact']);
    expect(said.code).toBe(0);
    const recording = JSON.parse(said.out) as { title: string; events: { type: string }[] };
    expect(recording.title).toBe('Two checkouts');
    expect(said.out).not.toContain('/home/robin');
    expect(said.out.trim().split('\n')).toHaveLength(1);
    expect(said.err).toBe(
      'Recorded 6 turns, 5 steps and 2 sub-agents from session.jsonl.\nScrubbed 3 home paths, 0 email addresses and 0 secrets.\n',
    );
  });

  it('counts what it scrubbed', () => {
    const said = main(['record', 'test/fixtures/transcripts/trouble/session.jsonl', '--details']);
    expect(said.err).toContain('Scrubbed 1 home path, 1 email address and 2 secrets.');
    expect(said.out).not.toContain('made-up-token-for-tests');
    expect(said.out).not.toContain('robin@example.com');
  });

  it('checks a record: the schema, a source, and nothing that scrubbing would remove', () => {
    const folder = mkdtempSync(join(tmpdir(), 'acta-check-'));
    try {
      const recorded = join(folder, 'recorded.json');
      writeFileSync(recorded, main(['record', forked]).out);
      expect(main(['check', recorded])).toEqual({
        code: 0,
        out: `${recorded} passes: the schema takes it, and scrubbing changes nothing.\n`,
        err: '',
      });
      const leaky = join(folder, 'leaky.json');
      const at = '2026-01-15T12:00:00Z';
      writeFileSync(
        leaky,
        JSON.stringify({
          version: 1,
          events: [
            { type: 'run.started', at, run: { id: 'r', title: 'Write to robin@example.com' } },
            { type: 'turn.started', at, turn: { id: 't', run: 'r', speaker: { kind: 'agent', name: 'A' } } },
            { type: 'turn.text', at, turn: 't', text: 'Bearer abcd', mode: 'append' },
            { type: 'turn.text', at, turn: 't', text: 'efgh12345678', mode: 'append' },
          ],
        }),
      );
      const said = main(['check', leaky, '--json']);
      expect(said.code).toBe(1);
      const result = JSON.parse(said.out) as { ok: boolean; problems: { path: string }[] };
      expect(result.ok).toBe(false);
      expect(result.problems.map((problem) => problem.path)).toEqual(
        expect.arrayContaining(['/source', '/events/0/run/title']),
      );
      const late = join(folder, 'late.json');
      writeFileSync(
        late,
        JSON.stringify({
          version: 1,
          source: { kind: 'hand' },
          events: [{ type: 'run.started', at: 'banana', run: { id: 'r', title: 'T' } }],
        }),
      );
      expect(main(['check', late]).err).toBe(
        `${late} at /events/0/at: is not a date and time such as 2026-01-15T12:00:00Z.\n`,
      );
      expect(main(['check', join(folder, 'none.json')]).code).toBe(1);
      expect(main(['check', leaky, '--loud']).code).toBe(2);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('finds a secret that streamed text split in two', () => {
    const folder = mkdtempSync(join(tmpdir(), 'acta-split-'));
    try {
      const at = '2026-01-15T12:00:00Z';
      const split = join(folder, 'split.json');
      writeFileSync(
        split,
        JSON.stringify({
          version: 1,
          source: { kind: 'hand' },
          events: [
            { type: 'run.started', at, run: { id: 'r', title: 'T' } },
            { type: 'turn.started', at, turn: { id: 't', run: 'r', speaker: { kind: 'agent', name: 'A' } } },
            { type: 'turn.text', at, turn: 't', text: 'Write to robin@exam', mode: 'append' },
            { type: 'turn.text', at, turn: 't', text: 'ple.com now', mode: 'append' },
          ],
        }),
      );
      expect(main(['check', split]).err).toContain('its text, put together, holds what scrubbing removes');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('prints a record’s canonical form, the same one the published vector holds', () => {
    const vectors = 'schema/v1/samples/canonical';
    const said = main(['canonical', `${vectors}/twin-b.record.json`, '--json']);
    expect(said.code).toBe(0);
    expect(JSON.parse(said.out)).toEqual(
      JSON.parse(readFileSync(`${vectors}/twin-a.canonical.json`, 'utf8')) as unknown,
    );
    expect(said.out.trim().split('\n')).toHaveLength(1);
    expect(main(['canonical']).code).toBe(2);
    expect(main(['canonical', 'nowhere.json']).code).toBe(1);
  });

  it('exports a record to OpenTelemetry spans and imports them back to the same canonical form', () => {
    const folder = mkdtempSync(join(tmpdir(), 'acta-otel-'));
    try {
      const record = 'schema/v1/samples/record-agent-sdk.json';
      const bare = main(['otel', 'export', record]);
      expect(bare.code).toBe(0);
      expect(bare.out).not.toContain('Tidy the shop folder');
      const full = main(['otel', 'export', record, '--content', '--compact']);
      expect(full.out.trim().split('\n')).toHaveLength(1);
      const spans = join(folder, 'spans.json');
      writeFileSync(spans, full.out);
      const back = main(['otel', 'import', spans]);
      expect(back.code).toBe(0);
      const imported = join(folder, 'back.json');
      writeFileSync(imported, back.out);
      expect(main(['canonical', imported, '--json']).out).toBe(main(['canonical', record, '--json']).out);
      expect(main(['otel']).code).toBe(2);
      expect(main(['otel', 'import', record]).code).toBe(1);
      expect(main(['otel', 'export', record, '--strict']).code).toBe(2);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('reports what version 1 doesn’t know only when asked to be strict', () => {
    const folder = mkdtempSync(join(tmpdir(), 'acta-strict-'));
    try {
      const at = '2026-01-15T12:00:00Z';
      const odd = join(folder, 'odd.json');
      writeFileSync(
        odd,
        JSON.stringify({
          version: 1,
          source: { kind: 'hand' },
          events: [
            { type: 'run.started', at, run: { id: 'r', title: 'T', titel: 'typo' } },
            { type: 'run.paused', at, run: 'r' },
          ],
        }),
      );
      expect(main(['check', odd]).code).toBe(0);
      const strict = JSON.parse(main(['check', odd, '--strict', '--json']).out) as {
        problems: { path: string }[];
      };
      expect(strict.problems.map((problem) => problem.path)).toEqual(['/events/0/run/titel', '/events/1']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
