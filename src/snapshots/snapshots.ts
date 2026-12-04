import type { RunEvent } from '../record/events.ts';
import type { Speaker, TurnState } from '../record/model.ts';
import { scrubJson } from '../scrub/scrub.ts';

export interface SnapshotFrame {
  at: string;
  text: string;
  state?: TurnState;
  activity?: string;
}

export interface SnapshotOptions {
  turn: string;
  run: string;
  speaker?: Speaker;
  scrub?: boolean;
}

export function fromSnapshots(frames: SnapshotFrame[], options: SnapshotOptions): RunEvent[] {
  const events: RunEvent[] = [];
  const { turn, run } = options;
  let text = '';
  let activity: string | null = null;
  let ended = false;
  for (const frame of frames) {
    if (ended) break;
    if (events.length === 0) {
      const speaker = options.speaker ?? { kind: 'agent', name: 'Assistant' };
      events.push({ type: 'turn.started', at: frame.at, turn: { id: turn, run, speaker } });
    }
    if (frame.text !== text) {
      const appended = frame.text.startsWith(text) && text !== '';
      events.push({
        type: 'turn.text',
        at: frame.at,
        turn,
        text: appended ? frame.text.slice(text.length) : frame.text,
        mode: appended ? 'append' : 'replace',
      });
      text = frame.text;
    }
    const next = frame.activity ?? null;
    if (next !== activity) {
      events.push({ type: 'turn.activity', at: frame.at, turn, activity: next });
      activity = next;
    }
    if (frame.state && frame.state !== 'streaming') {
      events.push({ type: 'turn.ended', at: frame.at, turn, state: frame.state });
      ended = true;
    }
  }
  return options.scrub === false ? events : scrubJson(events);
}
