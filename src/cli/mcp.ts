import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Said } from './acta.ts';

type Json = Record<string, unknown>;

export const PROTOCOL = '2025-06-18';
const KNOWN = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);

const INSTRUCTIONS =
  "Acta is the record of an agent's run. Its tools record a Claude Code transcript, check a record against its schema and for anything scrubbing would remove, give a record's canonical form to compare two runs, and turn a record into OpenTelemetry spans and back. Each answers with the JSON its command prints. The acta skill teaches the loop.";

function inlined(value: unknown, defs: Record<string, unknown>, seen: string[]): unknown {
  if (Array.isArray(value)) return value.map((each) => inlined(each, defs, seen));
  if (!value || typeof value !== 'object') return value;
  const ref = (value as Json).$ref;
  if (typeof ref === 'string' && ref.startsWith('#/$defs/')) {
    const name = ref.slice('#/$defs/'.length);
    if (seen.includes(name)) return {};
    return inlined(defs[name], defs, [...seen, name]);
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== '$defs')
      .map(([key, inner]) => [key, inlined(inner, defs, seen)]),
  );
}

function schemaOf(name: string): Json {
  const schema = JSON.parse(
    readFileSync(new URL(`../../schema/v1/${name}.schema.json`, import.meta.url), 'utf8'),
  ) as Json;
  return inlined(schema, (schema.$defs ?? {}) as Record<string, unknown>, []) as Json;
}

interface Tool {
  name: string;
  description: string;
  inputSchema: Json;
  output?: string;
  argv(args: Json): string[];
}

const file = (says: string): Json => ({ type: 'string', minLength: 1, description: says });
const flag = (says: string): Json => ({ type: 'boolean', description: says });

const TOOLS: Tool[] = [
  {
    name: 'check',
    description:
      'Checks a record against its schema, and that scrubbing would change nothing in it. Answers with check.schema.json: ok, and each problem with its path. A record that fails is a finding, not an error.',
    inputSchema: {
      type: 'object',
      properties: {
        file: file('The record, a JSON file, relative to where the server runs.'),
        strict: flag("Also report every field and event type version 1 doesn't know."),
      },
      required: ['file'],
      additionalProperties: false,
    },
    output: 'check',
    argv: (args) => ['check', String(args.file), '--json', ...(args.strict === true ? ['--strict'] : [])],
  },
  {
    name: 'canonical',
    description:
      "Gives a record's canonical form, the form two runs of the same work share. Answers with canonical.schema.json.",
    inputSchema: {
      type: 'object',
      properties: { file: file('The record, a JSON file, relative to where the server runs.') },
      required: ['file'],
      additionalProperties: false,
    },
    output: 'canonical',
    argv: (args) => ['canonical', String(args.file), '--json'],
  },
  {
    name: 'record',
    description:
      "Reads a Claude Code or Agent SDK transcript, and its sub-agents' transcripts beside it, into a scrubbed record. Answers with record.schema.json.",
    inputSchema: {
      type: 'object',
      properties: {
        transcript: file('The transcript, a JSON lines file, relative to where the server runs.'),
        title: { type: 'string', minLength: 1, description: "The record's title, and the run's." },
        details: flag('Keep the first 40 lines of each tool result in its step.'),
      },
      required: ['transcript'],
      additionalProperties: false,
    },
    output: 'record',
    argv: (args) => [
      'record',
      String(args.transcript),
      '--compact',
      ...(typeof args.title === 'string' ? ['--title', args.title] : []),
      ...(args.details === true ? ['--details'] : []),
    ],
  },
  {
    name: 'otel',
    description:
      'Turns a record into OpenTelemetry spans, OTLP/JSON by the GenAI conventions (step export), or spans into a scrubbed record (step import).',
    inputSchema: {
      type: 'object',
      properties: {
        step: { type: 'string', enum: ['export', 'import'], description: 'Which way.' },
        file: file('The record to export, or the spans to import, relative to where the server runs.'),
        content: flag('On export, put the content in: text, tool inputs and results, what asks said.'),
      },
      required: ['step', 'file'],
      additionalProperties: false,
    },
    argv: (args) => [
      'otel',
      String(args.step),
      String(args.file),
      '--compact',
      ...(args.step === 'export' && args.content === true ? ['--content'] : []),
    ],
  },
];

function refused(args: unknown, tool: Tool): string | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'arguments must be an object';
  const given = args as Json;
  const properties = tool.inputSchema.properties as Record<string, Json>;
  for (const key of Object.keys(given))
    if (!(key in properties)) return `${tool.name} has no argument ${key}`;
  for (const key of tool.inputSchema.required as string[])
    if (given[key] === undefined) return `${tool.name} needs ${key}`;
  for (const [key, value] of Object.entries(given)) {
    const want = properties[key]!;
    if (want.type === 'boolean' && typeof value !== 'boolean') return `${key} must be true or false`;
    if (want.type === 'string' && (typeof value !== 'string' || value === ''))
      return `${key} must be a word or a path`;
    if (Array.isArray(want.enum) && !want.enum.includes(value))
      return `${key} must be ${want.enum.join(' or ')}`;
  }
  return null;
}

const text = (said: string) => ({ content: [{ type: 'text', text: said }], isError: true });

export function called(name: unknown, args: unknown, run: (argv: string[]) => Said): Json | null {
  const tool = TOOLS.find((each) => each.name === name);
  if (!tool) return null;
  const why = refused(args ?? {}, tool);
  if (why) return text(`${why}.`);
  let said: Said;
  try {
    said = run(tool.argv((args ?? {}) as Json));
  } catch (error) {
    return text(`${tool.name} couldn't run: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (said.code === 2 || said.out.trim() === '')
    return text(said.err.trim() || 'The command printed nothing.');
  const object = JSON.parse(said.out) as Json;
  const line = JSON.stringify(object);
  const finding = tool.name === 'check' && said.code === 1;
  if (said.code !== 0 && !finding)
    return { content: [{ type: 'text', text: said.err.trim() || line }], isError: true };
  return { structuredContent: object, content: [{ type: 'text', text: line }], isError: false };
}

export function listed(): Json[] {
  return TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.output && { outputSchema: schemaOf(tool.output) }),
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false },
  }));
}

export function answer(message: unknown, version: string, run: (argv: string[]) => Said): Json | null {
  if (!message || typeof message !== 'object' || Array.isArray(message))
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'A message is one JSON-RPC object.' },
    };
  const { id, method } = message as Json;
  if (id === undefined || id === null || method === undefined) return null;
  const params = ((message as Json).params ?? {}) as Json;
  const reply = (result: Json): Json => ({ jsonrpc: '2.0', id, result });
  const fail = (code: number, said: string): Json => ({ jsonrpc: '2.0', id, error: { code, message: said } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion:
          typeof params.protocolVersion === 'string' && KNOWN.has(params.protocolVersion)
            ? params.protocolVersion
            : PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'acta', version },
        instructions: INSTRUCTIONS,
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: listed() });
    case 'tools/call': {
      const result = called(params.name, params.arguments, run);
      return result ? reply(result) : fail(-32602, `Acta has no tool ${String(params.name)}.`);
    }
    default:
      return fail(-32601, `Acta's server has no method ${String(method)}.`);
  }
}

export function serve(version: string, run: (argv: string[]) => Said): void {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (line.trim() === '') return;
    let message: unknown;
    try {
      message = JSON.parse(line) as unknown;
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON.' } })}\n`,
      );
      return;
    }
    let out: Json | null;
    try {
      out = answer(message, version, run);
    } catch (error) {
      const id = message && typeof message === 'object' ? ((message as Json).id ?? null) : null;
      out = {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      };
    }
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  });
}
