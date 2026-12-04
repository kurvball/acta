import type { RunRecord, RunEvent } from './events.ts';
import {
  emptyModel,
  isSettled,
  STEP_KINDS,
  type Ask,
  type RunModel,
  type Step,
  type StepKind,
  type Turn,
} from './model.ts';

const replaceWhere = <T extends { id: string }>(items: T[], id: string, change: (item: T) => T): T[] => {
  const at = items.findIndex((item) => item.id === id);
  if (at === -1) return items;
  const next = items.slice();
  next[at] = change(items[at]!);
  return next;
};

const has = (items: { id: string }[], id: string): boolean => items.some((item) => item.id === id);

function changeStep(turns: Turn[], id: string, change: (step: Step) => Step): Turn[] {
  const owner = turns.find((turn) => turn.steps.some((step) => step.id === id));
  if (!owner) return turns;
  return replaceWhere(turns, owner.id, (turn) => ({ ...turn, steps: replaceWhere(turn.steps, id, change) }));
}

function endTurn(turn: Turn, event: Extract<RunEvent, { type: 'turn.ended' }>): Turn {
  const steps = turn.steps.map((step) =>
    step.state === 'running' ? { ...step, state: 'failed' as const, ended: event.at } : step,
  );
  const settled = { ...turn, state: event.state, ended: event.at, steps };
  delete settled.activity;
  return settled;
}

export function reduce(model: RunModel, event: RunEvent): RunModel {
  const next = apply(model, event);
  return next.runs === model.runs &&
    next.turns === model.turns &&
    next.asks === model.asks &&
    next.docs === model.docs
    ? model
    : next;
}

function apply(model: RunModel, event: RunEvent): RunModel {
  switch (event.type) {
    case 'run.started': {
      if (has(model.runs, event.run.id)) return model;
      const run = { ...event.run, state: event.run.state ?? 'working', started: event.at };
      return { ...model, runs: [...model.runs, run] };
    }
    case 'run.state':
      return {
        ...model,
        runs: replaceWhere(model.runs, event.run, (run) => {
          const next = { ...run, state: event.state };
          if (isSettled(event.state)) {
            next.ended = event.at;
            delete next.activity;
          } else delete next.ended;
          return next;
        }),
      };
    case 'run.activity':
      return {
        ...model,
        runs: replaceWhere(model.runs, event.run, (run) => {
          const next = { ...run };
          if (event.activity === null) delete next.activity;
          else next.activity = event.activity;
          return next;
        }),
      };
    case 'turn.started': {
      if (has(model.turns, event.turn.id)) return model;
      const { id, run, speaker, attachments } = event.turn;
      const turn: Turn = {
        id,
        run,
        speaker,
        text: '',
        state: 'streaming',
        steps: [],
        attachments: attachments ?? [],
        started: event.at,
      };
      return { ...model, turns: [...model.turns, turn] };
    }
    case 'turn.text':
      return {
        ...model,
        turns: replaceWhere(model.turns, event.turn, (turn) => ({
          ...turn,
          text: event.mode === 'append' ? turn.text + event.text : event.text,
        })),
      };
    case 'turn.activity':
      return {
        ...model,
        turns: replaceWhere(model.turns, event.turn, (turn) => {
          const next = { ...turn };
          if (event.activity === null) delete next.activity;
          else next.activity = event.activity;
          return next;
        }),
      };
    case 'turn.ended':
      return { ...model, turns: replaceWhere(model.turns, event.turn, (turn) => endTurn(turn, event)) };
    case 'step.started': {
      if (model.turns.some((turn) => has(turn.steps, event.step.id))) return model;
      const kind = (STEP_KINDS as readonly string[]).includes(event.step.kind)
        ? (event.step.kind as StepKind)
        : 'tool';
      const step: Step = { ...event.step, kind, state: 'running', started: event.at };
      return {
        ...model,
        turns: replaceWhere(model.turns, event.turn, (turn) => ({ ...turn, steps: [...turn.steps, step] })),
      };
    }
    case 'step.ended':
      return {
        ...model,
        turns: changeStep(model.turns, event.step, (step) => ({
          ...step,
          state: event.state,
          ended: event.at,
          ...(event.detail !== undefined && { detail: event.detail }),
        })),
      };
    case 'ask.opened': {
      const ask: Ask = { ...event.ask, state: 'open', asked: event.at };
      const known = model.asks.find((each) => each.id === event.ask.id);
      if (!known) return { ...model, asks: [...model.asks, ask] };
      if (known.state === 'open') return model;
      return { ...model, asks: replaceWhere(model.asks, known.id, () => ask) };
    }
    case 'ask.closed':
      return {
        ...model,
        asks: replaceWhere(model.asks, event.ask, (ask) => ({
          ...ask,
          state: event.state,
          ...(event.answer && { answer: { ...event.answer, at: event.at } }),
        })),
      };
    case 'doc.set':
      return has(model.docs, event.doc.id)
        ? { ...model, docs: replaceWhere(model.docs, event.doc.id, () => event.doc) }
        : { ...model, docs: [...model.docs, event.doc] };
    default:
      return model;
  }
}

const timeOf = (at: string | number): number => (typeof at === 'number' ? at : Date.parse(at));

export type Readable = Pick<RunRecord, 'events'> & Partial<RunRecord>;

export function replay(record: Readable | RunEvent[], until?: string | number): RunModel {
  const events = Array.isArray(record) ? record : record.events;
  const end = until === undefined ? Number.POSITIVE_INFINITY : timeOf(until);
  let model = emptyModel();
  for (const event of events) if (timeOf(event.at) <= end) model = reduce(model, event);
  return model;
}

export function combine(...records: (Readable | RunEvent[])[]): RunRecord {
  const events = records
    .flatMap((record, from) =>
      (Array.isArray(record) ? record : record.events).map((event, order) => ({
        event,
        from,
        order,
      })),
    )
    .sort((a, b) => timeOf(a.event.at) - timeOf(b.event.at) || a.from - b.from || a.order - b.order)
    .map(({ event }) => event);
  const kinds = new Set(
    records.flatMap((record) => (!Array.isArray(record) && record.source ? [record.source.kind] : [])),
  );
  const first = records.find((record) => !Array.isArray(record) && record.source) as RunRecord | undefined;
  const source = kinds.size === 1 && first ? first.source : { kind: kinds.size === 0 ? 'hand' : 'mixed' };
  return { version: 1, source, events };
}

export function span(record: Readable | RunEvent[]): { from: number; to: number } | null {
  const events = Array.isArray(record) ? record : record.events;
  if (events.length === 0) return null;
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    const time = timeOf(event.at);
    if (time < from) from = time;
    if (time > to) to = time;
  }
  return { from, to };
}
