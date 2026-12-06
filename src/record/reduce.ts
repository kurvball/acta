import type { RunRecord, RunEvent } from './events.ts';
import {
  ASK_KINDS,
  emptyModel,
  isSettled,
  STEP_KINDS,
  type Ask,
  type AskKind,
  type Run,
  type Call,
  type Limit,
  type RunModel,
  type Step,
  type StepKind,
  type Turn,
  type Usage,
} from './model.ts';

const replaceWhere = <T extends { id: string }>(items: T[], id: string, change: (item: T) => T): T[] => {
  const at = items.findIndex((item) => item.id === id);
  if (at === -1) return items;
  const next = items.slice();
  next[at] = change(items[at]!);
  return next;
};

const has = (items: { id: string }[], id: string): boolean => items.some((item) => item.id === id);

const withOpenAsk = (model: RunModel, id: string, change: (ask: Ask) => Ask): RunModel => {
  const asks = replaceWhere(model.asks, id, (ask) => (ask.state === 'open' ? change(ask) : ask));
  return asks === model.asks ? model : { ...model, asks };
};

const listed = <T>(items: T[] | undefined): T[] => (Array.isArray(items) ? items : []);

function closeAsk(ask: Ask, event: Extract<RunEvent, { type: 'ask.closed' }>): Ask {
  const next: Ask = {
    ...ask,
    state: event.state,
    ...(event.answer && { answer: { ...event.answer, at: event.at } }),
  };
  delete next.deferred;
  if (event.reason === undefined) delete next.reason;
  else next.reason = event.reason;
  return next;
}

function withLimit(run: Run, event: Extract<RunEvent, { type: 'limit.reported' }>): Run {
  const limit: Limit = {
    window: event.window,
    at: event.at,
    ...(event.utilization !== undefined && { utilization: event.utilization }),
    ...(event.resets !== undefined && { resets: event.resets }),
    ...(event.status !== undefined && { status: event.status }),
    ...(event.threshold !== undefined && { threshold: event.threshold }),
  };
  const before = listed(run.limits);
  const at = before.findIndex((each) => each.window === limit.window);
  return {
    ...run,
    limits: at === -1 ? [...before, limit] : before.map((each, i) => (i === at ? limit : each)),
  };
}

const withRun = (model: RunModel, id: string, change: (run: Run) => Run): RunModel => {
  const runs = replaceWhere(model.runs, id, change);
  return runs === model.runs ? model : { ...model, runs };
};

function changeStep(turns: Turn[], id: string, change: (step: Step) => Step): Turn[] {
  const owner = turns.find((turn) => turn.steps.some((step) => step.id === id));
  if (!owner) return turns;
  return replaceWhere(turns, owner.id, (turn) => ({ ...turn, steps: replaceWhere(turn.steps, id, change) }));
}

function endTurn(turn: Turn, event: Extract<RunEvent, { type: 'turn.ended' }>): Turn {
  const steps = turn.steps.map((step) =>
    step.state === 'running' ? { ...step, state: 'failed' as const, ended: event.at } : step,
  );
  const settled: Turn = { ...turn, state: event.state, ended: event.at, steps };
  delete settled.activity;
  delete settled.streaming;
  if (event.reason !== undefined) settled.reason = event.reason;
  if (event.output !== undefined) settled.output = event.output;
  return settled;
}

const USAGE_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning'] as const;

function totalOf(calls: Call[]): Usage {
  const total: Usage = {};
  for (const call of calls)
    for (const key of USAGE_KEYS) {
      const value = call.usage[key];
      if (typeof value === 'number') total[key] = (total[key] ?? 0) + value;
    }
  return total;
}

function withCall(turn: Turn, event: Extract<RunEvent, { type: 'turn.usage' }>): Turn {
  const call: Call = {
    usage: event.usage,
    ...(event.response !== undefined && { response: event.response }),
    ...(event.id !== undefined && { id: event.id }),
    ...(event.model !== undefined && { model: event.model }),
    ...(event.provider !== undefined && { provider: event.provider }),
    ...(event.finish !== undefined && { finish: event.finish }),
  };
  const before = turn.calls ?? [];
  const same = before.findIndex((each) =>
    call.id !== undefined
      ? each.id === call.id
      : call.response !== undefined && each.response === call.response,
  );
  const calls =
    same === -1 ? [...before, call] : before.map((each, at) => (at === same ? { ...each, ...call } : each));
  const rank = (each: Call): number => each.response ?? Number.MAX_SAFE_INTEGER;
  const ordered = calls
    .map((each, place) => ({ each, place }))
    .sort((x, y) => rank(x.each) - rank(y.each) || x.place - y.place)
    .map(({ each }) => each);
  const next: Turn = { ...turn, calls, usage: totalOf(calls) };
  for (const key of ['model', 'provider', 'finish'] as const) {
    const value = ordered.findLast((each) => each[key] !== undefined)?.[key];
    if (value !== undefined) next[key] = value;
  }
  return next;
}

function withText(turn: Turn, event: Extract<RunEvent, { type: 'turn.text' }>): Turn {
  if (event.partial === true)
    return { ...turn, streaming: event.mode === 'append' ? (turn.streaming ?? '') + event.text : event.text };
  if (turn.streaming !== undefined) {
    const settled = { ...turn };
    delete settled.streaming;
    return withText(settled, event);
  }
  const text = event.mode === 'append' ? turn.text + event.text : event.text;
  if (event.response === undefined) {
    const next = { ...turn, text };
    if (event.mode === 'replace') delete next.said;
    return next;
  }
  const before = event.mode === 'replace' ? [] : (turn.said ?? []);
  const at = before.findIndex((each) => each.response === event.response);
  const said =
    at === -1
      ? [...before, { response: event.response, text: event.text }].sort(
          (x, y) => (x.response ?? 0) - (y.response ?? 0),
        )
      : before.map((each, index) => (index === at ? { ...each, text: each.text + event.text } : each));
  return { ...turn, text, said };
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
          if (event.reason !== undefined && (event.state === 'failed' || event.state === 'stopped'))
            next.reason = event.reason;
          else delete next.reason;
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
      return { ...model, turns: replaceWhere(model.turns, event.turn, (turn) => withText(turn, event)) };
    case 'turn.usage':
      return { ...model, turns: replaceWhere(model.turns, event.turn, (turn) => withCall(turn, event)) };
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
      const step: Step = {
        ...event.step,
        kind,
        state: 'running',
        started: event.at,
        ...(kind !== event.step.kind && { ownKind: event.step.kind }),
      };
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
          ...(event.reason !== undefined && { reason: event.reason }),
          ...(event.exit !== undefined && { exit: event.exit }),
          ...(event.files !== undefined && { files: event.files }),
        })),
      };
    case 'ask.opened': {
      const { kind: own, ...rest } = event.ask;
      const kind = own === undefined || (ASK_KINDS as readonly string[]).includes(own) ? own : 'question';
      const ask: Ask = {
        ...rest,
        state: 'open',
        asked: event.at,
        ...(kind !== undefined && { kind: kind as AskKind }),
        ...(own !== undefined && kind !== own && { ownKind: own }),
      };
      const known = model.asks.find((each) => each.id === event.ask.id);
      if (!known) return { ...model, asks: [...model.asks, ask] };
      if (known.state === 'open') return model;
      return { ...model, asks: replaceWhere(model.asks, known.id, () => ask) };
    }
    case 'ask.closed':
      return { ...model, asks: replaceWhere(model.asks, event.ask, (ask) => closeAsk(ask, event)) };
    case 'ask.deferred':
      return withOpenAsk(model, event.ask, (ask) => ({
        ...ask,
        deferred: { at: event.at, ...(event.until !== undefined && { until: event.until }) },
      }));
    case 'ask.resumed':
      return withOpenAsk(model, event.ask, (ask) => {
        const next = { ...ask };
        delete next.deferred;
        return next;
      });
    case 'ask.reminded':
      return withOpenAsk(model, event.ask, (ask) => ({
        ...ask,
        reminders: [
          ...listed(ask.reminders),
          {
            at: event.at,
            ...(event.to !== undefined && { to: event.to }),
            ...(event.by !== undefined && { by: event.by }),
          },
        ],
      }));
    case 'ask.relayed':
      return withOpenAsk(model, event.ask, (ask) => ({
        ...ask,
        for: event.to,
        relays: [
          ...listed(ask.relays),
          { at: event.at, to: event.to, ...(event.by !== undefined && { by: event.by }) },
        ],
      }));
    case 'doc.set':
      return has(model.docs, event.doc.id)
        ? { ...model, docs: replaceWhere(model.docs, event.doc.id, () => event.doc) }
        : { ...model, docs: [...model.docs, event.doc] };
    case 'todo.set':
      return withRun(model, event.run, (run) => ({ ...run, todos: event.items }));
    case 'checkpoint':
      return withRun(model, event.run, (run) =>
        has(run.checkpoints ?? [], event.id)
          ? run
          : {
              ...run,
              checkpoints: [
                ...(run.checkpoints ?? []),
                {
                  id: event.id,
                  at: event.at,
                  ...(event.turn !== undefined && { turn: event.turn }),
                  ...(event.files !== undefined && { files: event.files }),
                },
              ],
            },
      );
    case 'checkpoint.restored':
      return withRun(model, event.run, (run) =>
        has(run.checkpoints ?? [], event.checkpoint)
          ? {
              ...run,
              checkpoints: replaceWhere(run.checkpoints!, event.checkpoint, (each) => ({
                ...each,
                restored: event.at,
              })),
            }
          : run,
      );
    case 'context.compacted':
      return withRun(model, event.run, (run) => ({
        ...run,
        compactions: [
          ...(run.compactions ?? []),
          {
            trigger: event.trigger,
            at: event.at,
            ...(event.before !== undefined && { before: event.before }),
            ...(event.after !== undefined && { after: event.after }),
          },
        ],
      }));
    case 'limit.reported':
      return withRun(model, event.run, (run) => withLimit(run, event));
    case 'session.started':
      return withRun(model, event.run, (run) =>
        listed(run.sessions).some((each) => each.session === event.session)
          ? run
          : {
              ...run,
              sessions: [
                ...listed(run.sessions),
                {
                  session: event.session,
                  at: event.at,
                  ...(event.notes !== undefined && { notes: event.notes }),
                },
              ],
            },
      );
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
