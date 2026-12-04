import { describe, expect, it } from 'vitest';
import { fromSnapshots } from './snapshots.ts';

describe('fromSnapshots', () => {
  it('turns whole-text snapshots with a status word into a turn, unscrubbed on request', () => {
    const events = fromSnapshots(
      [
        { at: '2026-01-15T12:00:00Z', text: '', activity: 'Checking your sources' },
        { at: '2026-01-15T12:00:01Z', text: 'Three', activity: 'Checking your sources' },
        { at: '2026-01-15T12:00:02Z', text: 'Three ideas', activity: 'Writing' },
        { at: '2026-01-15T12:00:03Z', text: 'Two ideas', state: 'done' },
        { at: '2026-01-15T12:00:04Z', text: 'ignored' },
      ],
      { turn: 't', run: 'r', scrub: false },
    );
    expect(events.map((event) => event.type)).toEqual([
      'turn.started',
      'turn.activity',
      'turn.text',
      'turn.text',
      'turn.activity',
      'turn.text',
      'turn.activity',
      'turn.ended',
    ]);
    expect(
      events
        .filter((event) => event.type === 'turn.text')
        .map((event) => event.type === 'turn.text' && [event.mode, event.text]),
    ).toEqual([
      ['replace', 'Three'],
      ['append', ' ideas'],
      ['replace', 'Two ideas'],
    ]);
  });

  it('scrubs each frame whole, and holds back a word still being written', () => {
    const texts = (frames: { at: string; text: string; state?: 'done' }[]) =>
      fromSnapshots(frames, { turn: 't', run: 'r' })
        .filter((event) => event.type === 'turn.text')
        .map((event) => event.type === 'turn.text' && [event.mode, event.text]);
    expect(
      texts([
        { at: '2026-01-15T12:00:00Z', text: 'Mail robin@exa' },
        { at: '2026-01-15T12:00:01Z', text: 'Mail robin@example.com today' },
        { at: '2026-01-15T12:00:02Z', text: 'Mail robin@example.com today.', state: 'done' },
      ]),
    ).toEqual([
      ['replace', 'Mail '],
      ['append', '[email] '],
      ['append', 'today.'],
    ]);
    const sent = JSON.stringify(
      fromSnapshots(
        [
          { at: '2026-01-15T12:00:00Z', text: 'Bearer abcd' },
          { at: '2026-01-15T12:00:01Z', text: 'Bearer abcdefgh12345678 is it', state: 'done' },
        ],
        { turn: 't', run: 'r' },
      ),
    );
    expect(sent).not.toContain('abcd');
  });
});
