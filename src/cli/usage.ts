export interface Option {
  flag: string;
  value?: string;
  says: string;
}

export interface Command {
  name: string;
  args: string;
  says: string;
  options: Option[];
}

export const COMMANDS: Command[] = [
  {
    name: 'record',
    args: '<transcript.jsonl>',
    says: "Reads a Claude Code or Agent SDK transcript, and its sub-agents' transcripts beside it, and prints a record of the run, as JSON. Home folders, email addresses and secrets are always scrubbed.",
    options: [
      { flag: '--title', value: '<words>', says: "The record's title, and the run's." },
      {
        flag: '--details',
        says: 'Keeps the first 40 lines of each tool result in its step. Without it, results are left out.',
      },
      { flag: '--compact', says: 'Prints the JSON on one line.' },
    ],
  },
  {
    name: 'check',
    args: '<record.json>',
    says: 'Checks a record against its schema, and that scrubbing would change nothing in it, string by string and in its text put together. Prints each problem, or that it passes.',
    options: [
      {
        flag: '--json',
        says: 'Prints the result as JSON, as schema/v1/check.schema.json describes: ok, and each problem with its path.',
      },
      {
        flag: '--strict',
        says: "Also reports every field and event type version 1 doesn't know, which an open schema lets through: a misspelt field, for one.",
      },
    ],
  },
  {
    name: 'canonical',
    args: '<record.json>',
    says: 'Prints the canonical form of a record: the form two runs of the same work share, with structural ids and no times, usage or source ids. The canonical algorithm page specifies it.',
    options: [{ flag: '--json', says: 'Prints the JSON on one line.' }],
  },
  {
    name: 'otel export',
    args: '<record.json>',
    says: "Prints a record as OpenTelemetry spans, OTLP/JSON, by the GenAI conventions: a run is invoke_agent, a model call chat, a tool step execute_tool. The record's text, tool inputs and results stay out unless asked for.",
    options: [
      {
        flag: '--content',
        says: 'Puts the content in too: text, tool inputs and results, what asks said. A record exported with it and imported back has the same canonical form.',
      },
      { flag: '--compact', says: 'Prints the JSON on one line.' },
    ],
  },
  {
    name: 'otel import',
    args: '<spans.json>',
    says: 'Reads OpenTelemetry spans, OTLP/JSON, and prints a record of the run, scrubbed. Spans Acta wrote come back whole; spans another tool wrote are read by the GenAI conventions.',
    options: [{ flag: '--compact', says: 'Prints the JSON on one line.' }],
  },
  {
    name: 'mcp',
    args: '',
    says: "Serves check, canonical, record and otel as MCP tools on stdio, for an agent's client to start. Each tool answers with the JSON its command prints, and the acta skill teaches the loop.",
    options: [],
  },
  { name: 'help', args: '', says: 'Prints how to use the command.', options: [] },
  { name: '--version', args: '', says: "Prints Acta's version.", options: [] },
];

export const EXIT_CODES: { code: number; says: string }[] = [
  { code: 0, says: 'The command did what it was asked.' },
  { code: 1, says: "A file doesn't exist or can't be read, or the record fails its check." },
  { code: 2, says: 'The command or an option is wrong.' },
];

export function usage(): string {
  const lines = ['Usage: acta <command>', '', 'Commands:'];
  for (const command of COMMANDS) {
    const options = command.options.map(
      (option) => `[${option.flag}${option.value ? ` ${option.value}` : ''}]`,
    );
    lines.push(`  ${[command.name, command.args, ...options].filter(Boolean).join(' ')}`);
    lines.push(`      ${command.says}`);
    for (const option of command.options) lines.push(`      ${option.flag}  ${option.says}`);
  }
  return lines.join('\n');
}
