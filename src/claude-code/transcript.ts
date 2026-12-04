import type { RunEvent, RunRecord } from '../record/events.ts';
import { scrubJson } from '../scrub/scrub.ts';
import { claudeCodeReader, type ClaudeCodeOptions } from './claude-code.ts';
import { firstModel, lastTitle } from './lines.ts';
import { record, text } from './tools.ts';

const timeOf = (event: RunEvent): number => Date.parse(event.at);

export function fromClaudeCode(lines: unknown[], options: ClaudeCodeOptions = {}): RunRecord {
  const model = options.model ?? firstModel(lines);
  const title = options.title ?? lastTitle(lines);
  const reader = claudeCodeReader({
    ...options,
    scrub: false,
    ...(model && { model }),
    ...(title && { title }),
  });
  const events = lines.flatMap((line) => reader.read(line));
  const last = lines.map((line) => text(record(line)?.timestamp)).findLast((time) => time !== '');
  const folders = new Map<string, string>();
  for (const [child, agentId] of reader.children) {
    const own = options.subagents?.[agentId] ?? [];
    const cwd = own.map((line) => text(record(line)?.cwd)).find((each) => each !== '');
    if (cwd) folders.set(child, cwd);
    for (const line of own) events.push(...reader.readAs(child, line));
    if (own.length > 0) events.push(...reader.close(child));
  }
  events.push(...reader.end(last));
  const ordered = events
    .map((event) =>
      event.type === 'run.started' && folders.has(event.run.id)
        ? { ...event, run: { ...event.run, cwd: folders.get(event.run.id)! } }
        : event,
    )
    .map((event, order) => ({ event, order }))
    .sort((a, b) => timeOf(a.event) - timeOf(b.event) || a.order - b.order)
    .map(({ event }) => event);
  const made: RunRecord = { version: 1, source: reader.source, ...(title && { title }), events: ordered };
  return options.scrub === false ? made : scrubJson(made);
}
