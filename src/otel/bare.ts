import type { RunEvent } from '../record/events.ts';

export type Bare = { type: string; at: string } & Record<string, unknown>;

function without<T extends object>(value: T, ...keys: string[]): T {
  const copy = { ...value } as Record<string, unknown>;
  for (const key of keys) delete copy[key];
  return copy as T;
}

export function bare(event: RunEvent): Bare | null {
  switch (event.type) {
    case 'run.started': {
      const run = without(event.run, 'activity');
      return {
        ...event,
        run: { ...run, title: '', ...(run.fork && { fork: { ...run.fork, reason: '' } }) },
      };
    }
    case 'turn.started': {
      const { speaker, attachments } = event.turn;
      return {
        ...event,
        turn: {
          ...event.turn,
          speaker: { ...speaker, name: speaker.kind === 'person' ? '' : speaker.name },
          ...(attachments && { attachments: attachments.map((each) => ({ ...each, name: '' })) }),
        },
      };
    }
    case 'run.activity':
    case 'turn.activity':
    case 'turn.text':
      return null;
    case 'turn.ended':
      return without(event, 'output');
    case 'step.started':
      return {
        ...event,
        step: {
          ...event.step,
          label: '',
          ...(event.step.tool && { tool: without(event.step.tool, 'input') }),
        },
      };
    case 'step.ended':
      return without(event, 'detail');
    case 'ask.opened': {
      const ask = without(event.ask, 'command', 'title', 'why', 'input', 'risk', 'suggestions');
      return {
        ...event,
        ask: { ...ask, says: '', choices: ask.choices.map((choice) => ({ ...choice, label: '' })) },
      };
    }
    case 'ask.closed':
      return event.answer
        ? { ...event, answer: { ...without(event.answer, 'text', 'input'), by: '' } }
        : event;
    case 'doc.set':
      return { ...event, doc: { ...event.doc, title: '', sections: [] } };
    case 'todo.set':
      return { ...event, items: event.items.map((item) => ({ text: '', state: item.state })) };
    case 'turn.usage':
    case 'run.state':
    case 'checkpoint':
    case 'checkpoint.restored':
    case 'context.compacted':
      return event;
    default: {
      const unknown = event as { type: string; at: string };
      return { type: unknown.type, at: unknown.at };
    }
  }
}
