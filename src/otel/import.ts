import type { RunEvent, RunRecord, Source } from '../record/events.ts';
import { scrubJson } from '../scrub/scrub.ts';
import { fromConventions, parsed, words } from './conventions.ts';
import { read, timeOf, type Otlp, type Span } from './otlp.ts';

type Loose = Record<string, unknown>;

function spansIn(otlp: Otlp): Span[] {
  return (otlp.resourceSpans ?? []).flatMap((resource) =>
    (resource.scopeSpans ?? []).flatMap((scope) => scope.spans ?? []),
  );
}

function fromActa(spans: Span[]): RunEvent[] {
  const found: { seq: number; event: RunEvent }[] = [];
  const add = (seq: unknown, event: unknown) => {
    if (typeof seq === 'number') found.push({ seq, event: event as RunEvent });
  };
  for (const span of spans) {
    const own = read(span.attributes);
    const start = timeOf(span.startTimeUnixNano);
    if (own['acta.run'] !== undefined)
      add(own['acta.seq'], { type: 'run.started', at: start, run: parsed(own['acta.run']) });
    if (own['acta.step'] !== undefined) {
      add(own['acta.seq'], {
        type: 'step.started',
        at: start,
        turn: own['acta.turn.id'],
        step: parsed(own['acta.step']),
      });
      if (own['acta.step.end'] !== undefined)
        add(own['acta.seq.ended'], {
          type: 'step.ended',
          at: timeOf(span.endTimeUnixNano),
          step: own['acta.step.id'],
          ...(parsed(own['acta.step.end']) as Loose),
        });
    }
    if (own['acta.usage'] !== undefined)
      add(own['acta.seq'], {
        type: 'turn.usage',
        at: timeOf(span.endTimeUnixNano),
        ...(parsed(own['acta.usage']) as Loose),
      });
    for (const item of span.events ?? []) {
      const fields = read(item.attributes);
      if (!item.name.startsWith('acta.')) continue;
      add(fields['acta.seq'], {
        type: item.name.slice('acta.'.length),
        at: timeOf(item.timeUnixNano),
        ...(parsed(fields['acta.event']) as Loose),
      });
    }
  }
  return found.sort((a, b) => a.seq - b.seq).map(({ event }) => event);
}

export interface ImportOptions {
  scrub?: boolean;
}

export function fromOtlp(otlp: Otlp, options: ImportOptions = {}): RunRecord {
  const spans = spansIn(otlp);
  const resource = read(otlp.resourceSpans?.[0]?.resource?.attributes);
  const acta = spans.some(
    (span) =>
      (span.attributes ?? []).some((each) => each.key.startsWith('acta.')) ||
      (span.events ?? []).some((each) => each.name.startsWith('acta.')),
  );
  const session = spans
    .map((span) => words(read(span.attributes)['gen_ai.conversation.id']))
    .find((each) => each !== '');
  const source: Source = { kind: 'otel', ...(session && { session }) };
  const title = words(resource['acta.record.title']);
  const made: RunRecord = {
    version: 1,
    source,
    ...(title && { title }),
    events: acta ? fromActa(spans) : fromConventions(spans),
  };
  return options.scrub === false ? made : scrubJson(made);
}
