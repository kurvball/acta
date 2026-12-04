import { describe, expect, it } from 'vitest';
import { fromSnapshots } from './snapshots.ts';

describe('fromSnapshots', () => {
  it('turns whole-text snapshots with a status word into a turn', () => {
    const events = fromSnapshots(
      [
        { at: '2026-01-15T12:00:00Z', text: '', activity: 'Checking your sources' },
        { at: '2026-01-15T12:00:01Z', text: 'Three', activity: 'Checking your sources' },
        { at: '2026-01-15T12:00:02Z', text: 'Three ideas', activity: 'Writing' },
        { at: '2026-01-15T12:00:03Z', text: 'Two ideas', state: 'done' },
        { at: '2026-01-15T12:00:04Z', text: 'ignored' },
      ],
      { turn: 't', run: 'r' },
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
});
