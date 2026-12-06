import type { RunEvent } from '../record/events.ts';
import type { Speaker } from '../record/model.ts';

export type Bare = { type: string; at: string } & Record<string, unknown>;

function without<T extends object>(value: T, ...keys: string[]): T {
  const copy = { ...value } as Record<string, unknown>;
  for (const key of keys) delete copy[key];
  return copy as T;
}

function nameless(speaker: Speaker): Speaker {
  const kept = without(speaker, 'onBehalfOf');
  return speaker.kind === 'person' || speaker.kind === 'teammate' ? { ...kept, name: '' } : kept;
}

export function bare(event: RunEvent): Bare | null {
  switch (event.type) {
    case 'run.started': {
      const run = without(event.run, 'activity', 'name', 'project');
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
          speaker: nameless(speaker),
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
      const ask = without(
        event.ask,
        'command',
        'title',
        'why',
        'input',
        'risk',
        'suggestions',
        'consequence',
      );
      return {
        ...event,
        ask: {
          ...ask,
          says: '',
          choices: ask.choices.map((choice) => ({ ...choice, label: '' })),
          ...(ask.for && { for: nameless(ask.for) }),
        },
      };
    }
    case 'ask.closed': {
      if (!event.answer) return event;
      const answer = without(event.answer, 'text', 'input');
      return {
        ...event,
        answer: { ...answer, by: '', ...(answer.speaker && { speaker: nameless(answer.speaker) }) },
      };
    }
    case 'ask.reminded':
    case 'ask.relayed':
      return {
        ...event,
        ...(event.to && { to: nameless(event.to) }),
        ...(event.by && { by: nameless(event.by) }),
      };
    case 'session.started':
      return without(event, 'notes');
    case 'doc.set':
      return { ...event, doc: { ...event.doc, title: '', sections: [] } };
    case 'todo.set':
      return { ...event, items: event.items.map((item) => ({ text: '', state: item.state })) };
    case 'turn.usage':
    case 'run.state':
    case 'checkpoint':
    case 'checkpoint.restored':
    case 'context.compacted':
    case 'ask.deferred':
    case 'ask.resumed':
    case 'limit.reported':
      return event;
    default: {
      const unknown = event as { type: string; at: string };
      return { type: unknown.type, at: unknown.at };
    }
  }
}
