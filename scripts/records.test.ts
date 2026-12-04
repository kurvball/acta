import { describe, expect, it } from 'vitest';
import { problemsIn, readsAsTranscript } from './records.ts';

const at = '2026-01-15T12:00:00Z';
const transcript = JSON.stringify({ type: 'user', sessionId: 's', message: { role: 'user', content: 'Hi' } });

describe('the record guard', () => {
  it('finds a transcript outside the fixtures, and leaves the fixtures alone', () => {
    expect(readsAsTranscript(`${transcript}\n`)).toBe(true);
    expect(readsAsTranscript('{"name":"acta"}')).toBe(false);
    const stream = JSON.stringify({ type: 'assistant', session_id: 's', message: { role: 'assistant' } });
    const late = `${'{"type":"summary"}\n'.repeat(40)}${stream}\n`;
    expect(readsAsTranscript(late)).toBe(true);
    expect(problemsIn(['notes/run.log'], () => late)).toHaveLength(1);
    const files: Record<string, string> = {
      'notes/session.jsonl': transcript,
      'test/fixtures/transcripts/plain/session.jsonl': transcript,
    };
    expect(problemsIn(Object.keys(files), (file) => files[file]!)).toEqual([
      'notes/session.jsonl reads as a transcript. Real transcripts are never committed; fixtures live in test/fixtures/.',
    ]);
  });

  it('checks every committed record', () => {
    const leaky = JSON.stringify({
      version: 1,
      source: { kind: 'hand' },
      events: [{ type: 'run.started', at, run: { id: 'r', title: 'Mail robin@example.com' } }],
    });
    expect(problemsIn(['samples/leaky.json'], () => leaky)).toEqual([
      'samples/leaky.json at /events/0/run/title: holds what scrubbing removes: a home folder, an email address or a secret.',
    ]);
  });
});
