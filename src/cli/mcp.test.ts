import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { main } from './acta.ts';
import { answer, PROTOCOL } from './mcp.ts';

type Json = Record<string, unknown>;

const call = (name: string, args: Json): Json =>
  answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, '1.0.0', main)!
    .result as Json;

const RECORD = 'schema/v1/samples/record-agent-sdk.json';

describe('acta mcp', () => {
  it('says who it is and lists its four tools, each with its schema and annotations', () => {
    const hello = answer(
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: PROTOCOL } },
      '1.0.0',
      main,
    )!;
    expect(hello.result).toMatchObject({
      protocolVersion: PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'acta', version: '1.0.0' },
    });
    const tools = (
      answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, '1.0.0', main)!.result as { tools: Json[] }
    ).tools;
    expect(tools.map((tool) => tool.name)).toEqual(['check', 'canonical', 'record', 'otel']);
    expect((tools[0]!.outputSchema as Json).$id).toBe('https://acta.kurvball.ca/schema/v1/check.schema.json');
    expect(tools[3]!.outputSchema).toBeUndefined();
    expect(tools.every((tool) => (tool.annotations as Json).readOnlyHint === true)).toBe(true);
  });

  it('answers each tool with the JSON its command prints', () => {
    const checked = call('check', { file: RECORD, strict: true });
    expect(checked).toMatchObject({ isError: false, structuredContent: { ok: true, problems: [] } });
    expect(JSON.parse((checked.content as { text: string }[])[0]!.text)).toEqual(checked.structuredContent);
    const form = call('canonical', { file: 'schema/v1/samples/canonical/twin-a.record.json' });
    expect(form.structuredContent).toEqual(
      JSON.parse(readFileSync('schema/v1/samples/canonical/twin-a.canonical.json', 'utf8')) as unknown,
    );
    const recorded = call('record', {
      transcript: 'test/fixtures/transcripts/forked/session.jsonl',
      title: 'Two checkouts',
    });
    expect(recorded.structuredContent).toMatchObject({
      version: 1,
      title: 'Two checkouts',
      source: { kind: 'claude-code' },
    });
    const spans = call('otel', { step: 'export', file: RECORD });
    expect(spans.structuredContent).toHaveProperty('resourceSpans');
  });

  it('answers a failing check as a finding, and refuses what the command refuses', () => {
    const failing = call('check', { file: 'package.json' });
    expect(failing).toMatchObject({ isError: false, structuredContent: { ok: false } });
    expect(call('canonical', { file: 'nowhere.json' })).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: "nowhere.json doesn't exist." }],
    });
    expect(call('check', { file: RECORD, json: true })).toMatchObject({
      isError: true,
      content: [{ text: 'check has no argument json.' }],
    });
    expect(call('otel', { step: 'sideways', file: RECORD })).toMatchObject({ isError: true });
    expect(
      answer({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'nope' } }, '1.0.0', main),
    ).toMatchObject({
      error: { code: -32602 },
    });
    expect(answer({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, '1.0.0', main)).toMatchObject({
      error: { code: -32601 },
    });
    expect(answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, '1.0.0', main)).toBeNull();
  });

  it('serves on stdio, writing nothing but the protocol on stdout', () => {
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'check', arguments: { file: RECORD } } },
    ];
    const ran = spawnSync(process.execPath, [fileURLToPath(new URL('./acta.ts', import.meta.url)), 'mcp'], {
      input: lines.map((line) => JSON.stringify(line)).join('\n') + '\n',
      encoding: 'utf8',
    });
    const said = ran.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Json);
    expect(said.map((each) => each.id)).toEqual([1, 2]);
    expect(said[1]).toMatchObject({ result: { isError: false, structuredContent: { ok: true } } });
  });
});
