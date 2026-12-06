import type { RunEvent, Source } from '../record/events.ts';
import { isSettled } from '../record/model.ts';
import { replay, type Readable } from '../record/reduce.ts';

export const RESTARTED = 'host-restarted';

export interface Resumed {
  run: string;
  count: number;
  idle: boolean;
  at: string;
  cwd?: string;
  source?: Source;
  closings(at: string): RunEvent[];
}

export function resumeFrom(record: Readable): Resumed | null {
  const model = replay(record);
  const root = model.runs.find((run) => !run.parent);
  if (!root) return null;
  const closings = (at: string): RunEvent[] => {
    const out: RunEvent[] = [];
    for (const turn of model.turns.filter((each) => each.state === 'streaming')) {
      for (const step of turn.steps.filter((each) => each.state === 'running'))
        out.push({ type: 'step.ended', at, step: step.id, state: 'failed', reason: RESTARTED });
      out.push({ type: 'turn.ended', at, turn: turn.id, state: 'stopped', reason: RESTARTED });
    }
    for (const ask of model.asks.filter((each) => each.state === 'open'))
      out.push({ type: 'ask.closed', at, ask: ask.id, state: 'withdrawn', reason: RESTARTED });
    for (const run of model.runs.filter((each) => !isSettled(each.state)))
      out.push({ type: 'run.state', at, run: run.id, state: 'stopped', reason: RESTARTED });
    return out;
  };
  const numbered = model.turns
    .filter((turn) => turn.run === root.id)
    .map((turn) => Number(/:(\d+)$/.exec(turn.id)?.[1] ?? 0));
  return {
    run: root.id,
    count: Math.max(model.turns.length, ...numbered),
    idle: true,
    at: record.events.reduce(
      (latest, event) => (Date.parse(event.at) > Date.parse(latest) ? event.at : latest),
      root.started,
    ),
    ...(root.cwd && { cwd: root.cwd }),
    ...(record.source && { source: record.source }),
    closings,
  };
}
