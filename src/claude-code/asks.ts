import { docFromMarkdown } from '../markdown/markdown.ts';
import type { RunEvent } from '../record/events.ts';
import type { StepState, Todo, TodoState } from '../record/model.ts';
import { answersIn, questionsIn, record, stepLabelOf, text, type Json } from './tools.ts';

export interface Pending {
  tool: string;
  run: string;
  input: Json;
  child?: string;
  asks: string[];
}

export interface Asking {
  emit(event: RunEvent): void;
  at(): string;
  speaker(owner: string): string;
  by: string;
  heard(step: string): boolean;
}

const TODO_STATES: Record<string, TodoState> = {
  pending: 'pending',
  in_progress: 'working',
  completed: 'done',
};

function todosIn(input: Json): Todo[] {
  const items = Array.isArray(input.todos) ? input.todos.map(record) : [];
  return items
    .filter((item): item is Json => item !== null && text(item.content) !== '')
    .map((item) => {
      const doing = text(item.activeForm);
      return {
        text: text(item.content),
        state: TODO_STATES[text(item.status)] ?? 'pending',
        ...(doing && { doing }),
      };
    });
}

export function openAsks(asking: Asking, open: Pending, step: string, turn: string): void {
  const owner = open.run;
  const at = asking.at();
  if (open.tool === 'TodoWrite') {
    asking.emit({ type: 'todo.set', at, run: owner, turn, items: todosIn(open.input) });
    return;
  }
  if (open.tool === 'AskUserQuestion') {
    const raw = Array.isArray(open.input.questions) ? open.input.questions.map(record) : [];
    for (const [i, question] of questionsIn(open.input).entries()) {
      const id = `${step}:${i + 1}`;
      open.asks.push(id);
      const multiple = raw.find((each) => text(each?.question) === question.says)?.multiSelect === true;
      asking.emit({
        type: 'ask.opened',
        at,
        ask: {
          id,
          run: owner,
          step,
          from: asking.speaker(owner),
          says: question.says,
          choices: question.choices,
          other: true,
          waiting: 'blocked',
          kind: 'question',
          ...(multiple && { multiple }),
        },
      });
    }
    return;
  }
  if (open.tool !== 'ExitPlanMode') return;
  const id = `${step}:approve`;
  open.asks.push(id);
  asking.emit({
    type: 'ask.opened',
    at,
    ask: {
      id,
      run: owner,
      step,
      from: asking.speaker(owner),
      says: 'Approve this approach?',
      choices: [
        { id: 'approve', label: 'Approve', intent: 'approve' },
        { id: 'decline', label: 'Keep refining', intent: 'decline' },
      ],
      waiting: 'blocked',
      kind: 'plan',
    },
  });
  const approach = text(open.input.plan);
  if (approach)
    asking.emit({
      type: 'doc.set',
      at,
      doc: { ...docFromMarkdown(`${step}:approach`, approach, 'Approach'), run: owner, kind: 'Approach' },
    });
}

function pickedIn(said: string, choices: { id: string; label: string }[]): string[] | null {
  const longest = [...choices].sort((a, b) => b.label.length - a.label.length);
  for (const option of longest) {
    if (said === option.label) return [option.id];
    if (!said.startsWith(`${option.label}, `)) continue;
    const rest = pickedIn(said.slice(option.label.length + 2), choices);
    if (rest) return [option.id, ...rest];
  }
  return null;
}

function answerOf(said: string, choices: { id: string; label: string }[], multiple: boolean, by: string) {
  const one = choices.find((option) => option.label === said);
  if (one) return { choice: one.id, by };
  const picked = multiple ? pickedIn(said, choices) : null;
  if (picked && picked.length > 0) return { choices: picked, by };
  return { text: said, by };
}

export function closeAsks(asking: Asking, open: Pending, line: Json, block: Json, state: StepState): void {
  const at = asking.at();
  const by = asking.by;
  if (open.tool === 'AskUserQuestion') {
    const answers = answersIn(line, block);
    const questions = questionsIn(open.input);
    const raw = Array.isArray(open.input.questions) ? open.input.questions.map(record) : [];
    open.asks.forEach((id, i) => {
      const question = questions[i];
      const said = question ? answers[question.says] : undefined;
      if (state !== 'ok' || said === undefined || !question)
        return asking.emit({ type: 'ask.closed', at, ask: id, state: 'withdrawn' });
      const multiple = raw.find((each) => text(each?.question) === question.says)?.multiSelect === true;
      asking.emit({
        type: 'ask.closed',
        at,
        ask: id,
        state: 'answered',
        answer: answerOf(said, question.choices, multiple, by),
      });
    });
  } else if (open.tool === 'ExitPlanMode') {
    for (const id of open.asks) {
      if (state === 'failed') asking.emit({ type: 'ask.closed', at, ask: id, state: 'withdrawn' });
      else
        asking.emit({
          type: 'ask.closed',
          at,
          ask: id,
          state: 'answered',
          answer: { choice: state === 'ok' ? 'approve' : 'decline', by },
        });
    }
  } else if (state === 'refused' && !asking.heard(text(block.tool_use_id))) {
    const step = text(block.tool_use_id);
    const id = `${step}:permission`;
    asking.emit({
      type: 'ask.opened',
      at,
      ask: {
        id,
        run: open.run,
        step,
        from: asking.speaker(open.run),
        says: `Allow this? ${stepLabelOf(open.tool, open.input)}`,
        choices: [
          { id: 'allow', label: 'Allow', intent: 'approve' },
          { id: 'deny', label: 'Deny', intent: 'decline' },
        ],
        waiting: 'blocked',
        kind: 'permission',
        tool: open.tool,
      },
    });
    asking.emit({ type: 'ask.closed', at, ask: id, state: 'answered', answer: { choice: 'deny', by } });
  }
}
