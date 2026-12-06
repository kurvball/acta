import type { RunEvent } from '../record/events.ts';
import type { Ask, Doc, Run, RunModel, Speaker, Step, Turn } from '../record/model.ts';
import { replay, type Readable } from '../record/reduce.ts';

export const CANONICAL_VERSION = 2;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Canonical {
  version: number;
  runs: Json[];
  docs: Json[];
}

const PATH_START = '(?<=^|[\\s"\'`=(\\[{,;:<>|]|file://)';
const PATH_END = '(?=$|[/\\\\\\s"\'`)\\]},;:<>|]|\\.(?:$|\\s))';

const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  );
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined)) as T;
}

interface Context {
  model: RunModel;
  ids: Map<string, string>;
  folders: { cwd: string; run: string }[];
}

function rewritePaths(text: string, own: string, context: Context): string {
  let out = text;
  const seen = new Set<string>();
  const folders = [...context.folders].sort(
    (a, b) => b.cwd.length - a.cwd.length || Number(b.run === own) - Number(a.run === own),
  );
  for (const folder of folders) {
    if (seen.has(folder.cwd)) continue;
    seen.add(folder.cwd);
    const replacement = folder.run === own ? '.' : `${context.ids.get(folder.run) ?? folder.run}:`;
    out = out.replace(new RegExp(`${PATH_START}${escapeRegExp(folder.cwd)}${PATH_END}`, 'g'), replacement);
  }
  return out;
}

function deepPaths(value: unknown, own: string, context: Context): Json {
  if (typeof value === 'string') return rewritePaths(value, own, context);
  if (Array.isArray(value)) return value.map((item) => deepPaths(item, own, context));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, inner]) => inner !== undefined)
        .map(([key, inner]) => [key, deepPaths(inner, own, context)]),
    ) as Json;
  return (value ?? null) as Json;
}

const speakerOf = (speaker: Speaker | undefined): Json | undefined =>
  speaker && (compact({ kind: speaker.kind, name: speaker.name, onBehalfOf: speaker.onBehalfOf }) as Json);

function stepIdOf(turnId: string, step: Step, slotless: number): string {
  return step.slot ? `${turnId}/s${step.slot.response}.${step.slot.call}` : `${turnId}/s${slotless}`;
}

function canonStep(step: Step, id: string, run: string, context: Context): Json {
  return deepPaths(
    compact({
      id,
      kind: step.ownKind ?? step.kind,
      tool: step.tool && compact({ name: step.tool.name, input: step.tool.input }),
      state: step.state,
      reason: step.reason,
      exit: step.exit,
      files: step.files,
      detail: step.detail,
      run: step.run && context.ids.get(step.run),
    }),
    run,
    context,
  );
}

function orderedSteps(turn: Turn): Step[] {
  return turn.steps
    .filter((step) => step.kind !== 'think')
    .map((step, place) => ({ step, place }))
    .sort((a, b) => {
      const x = a.step.slot;
      const y = b.step.slot;
      if (x && y) return x.response - y.response || x.call - y.call;
      if (x) return -1;
      if (y) return 1;
      return a.place - b.place;
    })
    .map(({ step }) => step);
}

function canonTurn(turn: Turn, id: string, run: string, context: Context): Json {
  const steps: Json[] = [];
  let slotless = 0;
  for (const step of orderedSteps(turn)) {
    if (!step.slot) slotless += 1;
    steps.push(canonStep(step, context.ids.get(step.id) ?? stepIdOf(id, step, slotless), run, context));
  }
  return deepPaths(
    compact({
      id,
      speaker: speakerOf(turn.speaker),
      text: turn.text.trim(),
      said: turn.said?.length
        ? turn.said.map((each) => compact({ response: each.response, text: each.text.trim() }))
        : undefined,
      state: turn.state,
      reason: turn.reason,
      model: turn.model,
      finish: turn.finish,
      output: turn.output as Json | undefined,
      attachments: turn.attachments.length > 0 ? turn.attachments.map((each) => each.name) : undefined,
      steps,
    }),
    run,
    context,
  );
}

function canonAsk(ask: Ask, id: string, run: string, context: Context): Json {
  return deepPaths(
    compact({
      id,
      step: ask.step && context.ids.get(ask.step),
      from: ask.from,
      says: ask.says,
      choices: ask.choices.map((choice) =>
        compact({ id: choice.id, label: choice.label, intent: choice.intent }),
      ),
      other: ask.other,
      risk: ask.risk,
      command: ask.command,
      waiting: ask.waiting,
      state: ask.state,
      kind: ask.ownKind ?? ask.kind,
      multiple: ask.multiple,
      tool: ask.tool,
      title: ask.title,
      why: ask.why,
      path: ask.path,
      suggestions: ask.suggestions as Json[] | undefined,
      confirm: ask.confirm,
      remember: ask.remember,
      input: ask.input as Json | undefined,
      for: speakerOf(ask.for),
      consequence: ask.consequence,
      reason: ask.reason,
      answer:
        ask.answer &&
        compact({
          choice: ask.answer.choice,
          choices: ask.answer.choices,
          text: ask.answer.text,
          by: ask.answer.by,
          speaker: speakerOf(ask.answer.speaker),
          input: ask.answer.input as Json | undefined,
          interrupt: ask.answer.interrupt,
        }),
    }),
    run,
    context,
  );
}

function canonDoc(doc: Doc, id: string, run: string, context: Context): Json {
  const sections = doc.sections.map((section) =>
    compact({
      heading: section.heading,
      state: section.state,
      before: section.before,
      changedBy: speakerOf(section.changedBy),
      blocks: section.blocks.map((block) =>
        block.kind === 'quote' && block.run ? { ...block, run: context.ids.get(block.run) } : block,
      ),
    }),
  );
  return deepPaths(
    compact({ id, title: doc.title, kind: doc.kind, state: doc.state, sections }),
    run,
    context,
  );
}

const isPath = (id: string): boolean => /[/\\]/.test(id);

function firstText(model: RunModel, run: Run): string {
  return (model.turns.find((turn) => turn.run === run.id)?.text ?? '').trim();
}

function rootTest(model: RunModel): (run: Run, at: number) => boolean {
  const before = new Map(model.runs.map((run, at) => [run.id, at]));
  return (run, at) => !run.parent || !((before.get(run.parent) ?? at) < at);
}

function assignIds(model: RunModel, context: Context): void {
  const isRoot = rootTest(model);
  const childrenOf = (parent: string | undefined): Run[] =>
    model.runs.filter((run, at) =>
      parent === undefined ? isRoot(run, at) : !isRoot(run, at) && run.parent === parent,
    );
  const contentKey = (run: Run, root: boolean): string =>
    sortedJson([
      root ? '' : run.title,
      firstText(model, run),
      sketch(model, run),
      placeholderTurns(model, run),
    ]);
  const name = (runs: Run[], prefix: string): void => {
    const keys = new Map(runs.map((run) => [run.id, contentKey(run, prefix === '')]));
    const sorted = [...runs].sort((a, b) => byCodeUnit(keys.get(a.id)!, keys.get(b.id)!));
    sorted.forEach((run, at) => {
      const id = `${prefix}r${at + 1}`;
      context.ids.set(run.id, id);
      nameInside(run, id);
    });
  };
  const nameInside = (run: Run, id: string): void => {
    const turns = model.turns.filter((turn) => turn.run === run.id);
    turns.forEach((turn, at) => {
      const turnId = `${id}/t${at + 1}`;
      context.ids.set(turn.id, turnId);
      let slotless = 0;
      for (const step of turn.steps) {
        if (step.kind === 'think') continue;
        if (!step.slot) slotless += 1;
        context.ids.set(step.id, stepIdOf(turnId, step, slotless));
      }
    });
    const startedBy = new Map<string, Run[]>();
    const loose: Run[] = [];
    for (const child of childrenOf(run.id)) {
      const step = child.fork?.step;
      if (step && context.ids.has(step)) startedBy.set(step, [...(startedBy.get(step) ?? []), child]);
      else loose.push(child);
    }
    for (const [step, runs] of startedBy) name(runs, `${context.ids.get(step)}/`);
    if (loose.length > 0) name(loose, `${id}/`);
  };
  name(childrenOf(undefined), '');
}

function placeholderTurns(model: RunModel, run: Run): Json[] {
  const own: Context = {
    model,
    ids: new Map(model.runs.filter((other) => other.id !== run.id).map((other) => [other.id, '?'])),
    folders: model.runs.filter((each) => each.cwd).map((each) => ({ cwd: each.cwd!, run: each.id })),
  };
  return model.turns
    .filter((turn) => turn.run === run.id)
    .map((turn, at) => canonTurn(turn, `?/t${at + 1}`, run.id, own));
}

function docsOf(docs: Doc[], own: string, prefix: string, context: Context): Json[] {
  const pathed = docs
    .filter((doc) => isPath(doc.id))
    .map((doc) => ({ doc, id: rewritePaths(doc.id, own, context) }))
    .sort((a, b) => byCodeUnit(a.id, b.id))
    .map(({ doc, id }) => canonDoc(doc, id, own, context));
  const named = docs
    .filter((doc) => !isPath(doc.id))
    .map((doc) => ({ doc, key: sortedJson(canonDoc(doc, '?', own, context)) }))
    .sort((a, b) => byCodeUnit(a.key, b.key))
    .map(({ doc }, at) => canonDoc(doc, `${prefix}d${at + 1}`, own, context));
  return [...pathed, ...named];
}

function sketch(model: RunModel, run: Run): unknown[] {
  return model.turns
    .filter((turn) => turn.run === run.id)
    .map((turn) => [
      turn.speaker.kind,
      turn.text.trim(),
      turn.steps
        .filter((step) => step.kind !== 'think')
        .map((step) => [step.ownKind ?? step.kind, step.tool?.name ?? '']),
    ]);
}

export function canonical(record: Readable | RunEvent[]): Canonical {
  const model = replay(record);
  const context: Context = { model, ids: new Map(), folders: [] };
  assignIds(model, context);
  context.folders = model.runs
    .filter((run) => run.cwd)
    .map((run) => ({ cwd: run.cwd!, run: run.id }))
    .sort((a, b) => byCodeUnit(context.ids.get(a.run)!, context.ids.get(b.run)!));
  const isRoot = rootTest(model);
  const runs = model.runs
    .map((run, at) => {
      const id = context.ids.get(run.id)!;
      const turns = model.turns
        .filter((turn) => turn.run === run.id)
        .map((turn) => canonTurn(turn, context.ids.get(turn.id)!, run.id, context));
      const asks = model.asks.filter((ask) => ask.run === run.id);
      const stepOf = (ask: Ask): string | undefined => (ask.step ? context.ids.get(ask.step) : undefined);
      const places = new Map(
        model.turns
          .filter((turn) => turn.run === run.id)
          .flatMap((turn) => orderedSteps(turn))
          .map((step, place) => [step.id, place]),
      );
      const raised = asks
        .map((ask, opened) => ({ ask, opened }))
        .filter(({ ask }) => stepOf(ask))
        .sort((a, b) => places.get(a.ask.step!)! - places.get(b.ask.step!)! || a.opened - b.opened)
        .map(({ ask }) => ask);
      const ordered = [...raised, ...asks.filter((ask) => !stepOf(ask))];
      const numbered = new Map<string, number>();
      const askIds = ordered.map((ask) => {
        const place = stepOf(ask) ?? id;
        const n = (numbered.get(place) ?? 0) + 1;
        numbered.set(place, n);
        return canonAsk(ask, `${place}/a${n}`, run.id, context);
      });
      const docs = docsOf(
        model.docs.filter((doc) => doc.run === run.id),
        run.id,
        `${id}/`,
        context,
      );
      return {
        sort: id,
        value: deepPaths(
          compact({
            id,
            parent: isRoot(run, at) ? undefined : context.ids.get(run.parent!),
            title: isRoot(run, at) ? undefined : run.title,
            state: run.state,
            reason: run.reason,
            model: run.model,
            told: run.told,
            fork:
              run.fork &&
              compact({
                reason: run.fork.reason,
                step: run.fork.step && context.ids.get(run.fork.step),
                group:
                  run.fork.group && run.fork.step && context.ids.get(run.fork.step)?.replace(/\.\d+$/, ''),
              }),
            join:
              run.join && context.ids.has(run.join.into)
                ? { into: context.ids.get(run.join.into)!, quorum: run.join.quorum }
                : undefined,
            turns,
            asks: askIds,
            docs,
            todos: run.todos?.length
              ? run.todos.map((todo) => ({ text: todo.text, state: todo.state }))
              : undefined,
            checkpoints: (run.checkpoints?.length ? run.checkpoints : undefined)?.map((checkpoint, place) =>
              compact({
                id: `${id}/c${place + 1}`,
                turn: checkpoint.turn && context.ids.get(checkpoint.turn),
                files: checkpoint.files,
                restored: checkpoint.restored === undefined ? undefined : true,
              }),
            ),
          }),
          run.id,
          context,
        ),
      };
    })
    .sort((a, b) => byCodeUnit(a.sort, b.sort))
    .map(({ value }) => value);
  const loose = docsOf(
    model.docs.filter((doc) => !doc.run || !context.ids.has(doc.run)),
    '',
    '',
    context,
  );
  return { version: CANONICAL_VERSION, runs, docs: loose };
}

export const canonicalText = (form: Canonical): string => sortedJson(form);
