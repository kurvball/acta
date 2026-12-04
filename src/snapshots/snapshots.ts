import type { RunEvent } from '../record/events.ts';
import type { Speaker, TurnState } from '../record/model.ts';
import { scrubText } from '../scrub/scrub.ts';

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

const settledPart = (text: string): string => {
  const end = Math.max(text.lastIndexOf(' '), text.lastIndexOf('\n'), text.lastIndexOf('\t'));
  return end === -1 ? '' : text.slice(0, end + 1);
};

export function fromSnapshots(frames: SnapshotFrame[], options: SnapshotOptions): RunEvent[] {
  const events: RunEvent[] = [];
  const { turn, run } = options;
  const scrub = options.scrub !== false;
  const clean = (text: string): string => (scrub ? scrubText(text) : text);
  let sent = '';
  let activity: string | null = null;
  let ended = false;
  for (const [index, frame] of frames.entries()) {
    if (ended) break;
    if (events.length === 0) {
      const speaker = options.speaker ?? { kind: 'agent', name: 'Assistant' };
      events.push({ type: 'turn.started', at: frame.at, turn: { id: turn, run, speaker } });
    }
    const last = index === frames.length - 1 || (frame.state !== undefined && frame.state !== 'streaming');
    const whole = clean(frame.text);
    const shown = !scrub || last ? whole : clean(settledPart(frame.text));
    if (shown !== sent && (shown !== '' || last)) {
      const appended = shown.startsWith(sent) && sent !== '';
      events.push({
        type: 'turn.text',
        at: frame.at,
        turn,
        text: appended ? shown.slice(sent.length) : shown,
        mode: appended ? 'append' : 'replace',
      });
      sent = shown;
    }
    const next = frame.activity === undefined ? null : clean(frame.activity);
    if (next !== activity) {
      events.push({ type: 'turn.activity', at: frame.at, turn, activity: next });
      activity = next;
    }
    if (frame.state && frame.state !== 'streaming') {
      events.push({ type: 'turn.ended', at: frame.at, turn, state: frame.state });
      ended = true;
    }
  }
  return events;
}
