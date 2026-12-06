import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEEP = process.argv.includes('--keep');

const WINDOWS = process.platform === 'win32';

function run(command: string, args: string[], cwd: string, input?: string): SpawnSyncReturns<string> {
  return spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: WINDOWS && command !== process.execPath,
    ...(input !== undefined && { input }),
  });
}

function must(command: string, args: string[], cwd: string): string {
  const done = run(command, args, cwd);
  assert.equal(done.status, 0, `${command} ${args.join(' ')} failed:\n${done.stderr}${done.stdout}`);
  return done.stdout;
}

const FILES = [
  'dist/index.js',
  'dist/index.d.ts',
  'dist/claude-code/index.js',
  'dist/agent-sdk/index.js',
  'dist/messages/index.js',
  'dist/otel/index.js',
  'dist/snapshots/index.js',
  'dist/markdown/index.js',
  'dist/cli/acta.js',
  'schema/v1/record.schema.json',
  'schema/v1/run-model.schema.json',
  'schema/v1/canonical.schema.json',
  'skill/acta/SKILL.md',
  'schema/v1/samples/canonical/twin-a.canonical.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
];

const LEFT_OUT = /\.test\.(js|d\.ts)$/;

const IMPORTS = [
  "import { canonical, replay, scrubText, RUN_EVENT_TYPES } from '@kurvball/acta';",
  "import { fromClaudeCode } from '@kurvball/acta/claude-code';",
  "import { fromSnapshots } from '@kurvball/acta/snapshots';",
  "import { agentSdkReader } from '@kurvball/acta/agent-sdk';",
  "import { fromMessages } from '@kurvball/acta/messages';",
  "import { fromOtlp, toOtlp } from '@kurvball/acta/otel';",
  "if (fromOtlp(toOtlp({ version: 1, source: { kind: 'hand' }, events: [] })).source.kind !== 'otel') process.exit(1);",
  "if (agentSdkReader().source.kind !== 'agent-sdk' || fromMessages([]).source.kind !== 'messages') process.exit(1);",
  "import { docFromMarkdown } from '@kurvball/acta/markdown';",
  "if (typeof fromClaudeCode !== 'function' || typeof fromSnapshots !== 'function' || typeof docFromMarkdown !== 'function') process.exit(1);",
  "if (replay({ version: 1, source: { kind: 'hand' }, events: [] }).runs.length !== 0 || RUN_EVENT_TYPES.length < 12) process.exit(1);",
  "if (scrubText('mail robin@example.com') !== 'mail [email]') process.exit(1);",
  "if (canonical({ version: 1, source: { kind: 'hand' }, events: [] }).version !== 2) process.exit(1);",
  "if (!RUN_EVENT_TYPES.includes('limit.reported') || typeof agentSdkReader().relayed !== 'function') process.exit(1);",
].join('\n');

function walk(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)],
  );
}

function smoke(): void {
  const work = mkdtempSync(join(tmpdir(), 'acta-smoke-'));
  try {
    must('pnpm', ['pack', '--pack-destination', work], ROOT);
    const tarball = readdirSync(work).find((name) => name.endsWith('.tgz'));
    assert.ok(tarball, 'pnpm pack wrote no tarball');
    const project = join(work, 'project');
    mkdirSync(project);
    writeFileSync(
      join(project, 'package.json'),
      `${JSON.stringify({ name: 'smoke', private: true, type: 'module' }, null, 2)}\n`,
    );
    must('npm', ['install', '--no-audit', '--no-fund', '--no-package-lock', join(work, tarball)], project);
    const installed = join(project, 'node_modules', '@kurvball', 'acta');
    for (const file of FILES) assert.ok(existsSync(join(installed, file)), `the package has no ${file}`);
    const leaked = walk(join(installed, 'dist')).filter((file) => LEFT_OUT.test(file));
    assert.deepEqual(leaked, [], 'tests stay out of the package');
    must(process.execPath, ['--input-type=module', '-e', IMPORTS], project);
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
    const bin = join(project, 'node_modules', '.bin', WINDOWS ? 'acta.cmd' : 'acta');
    assert.equal(must(bin, ['--version'], project).trim(), manifest.version);
    assert.match(must(bin, ['help'], project), /^Usage: acta <command>/);
    assert.equal(run(bin, ['nope'], project).status, 2, 'an unknown command exits with 2');
    cpSync(join(ROOT, 'test/fixtures/transcripts/forked'), join(project, 'forked'), { recursive: true });
    const recorded = run(bin, ['record', 'forked/session.jsonl', '--compact'], project);
    assert.equal(recorded.status, 0, recorded.stderr);
    const record = JSON.parse(recorded.stdout) as {
      version: number;
      source: { kind: string };
      events: { type: string }[];
    };
    assert.equal(record.version, 1);
    assert.equal(record.source.kind, 'claude-code');
    assert.equal(record.events.filter((event) => event.type === 'run.started').length, 3);
    assert.match(recorded.stderr, /2 sub-agents/);
    writeFileSync(join(project, 'record.json'), recorded.stdout);
    assert.match(must(bin, ['check', 'record.json'], project), /passes/);
    const form = JSON.parse(must(bin, ['canonical', 'record.json', '--json'], project)) as {
      version: number;
      runs: { id: string }[];
    };
    assert.equal(form.version, 2);
    const spans = JSON.parse(
      must(bin, ['otel', 'export', 'record.json', '--content', '--compact'], project),
    ) as {
      resourceSpans: { scopeSpans: { spans: { name: string }[] }[] }[];
    };
    const names = spans.resourceSpans[0]!.scopeSpans[0]!.spans.map((span) => span.name);
    assert.ok(
      names.some((name) => name.startsWith('invoke_agent')),
      'the export has an invoke_agent span',
    );
    const served = run(
      bin,
      ['mcp'],
      project,
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`,
    );
    const tools = (JSON.parse(served.stdout.trim()) as { result: { tools: { name: string }[] } }).result
      .tools;
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ['check', 'canonical', 'record', 'otel'],
      'acta mcp lists its tools',
    );
    assert.deepEqual(
      form.runs.map((each) => each.id).filter((id) => !id.includes('/')),
      ['r1'],
    );
    process.stdout.write(
      `The ${tarball} tarball installs, every entry loads, acta record, check, canonical and otel run, and acta mcp lists its tools in a fresh project.\n`,
    );
  } finally {
    if (KEEP) process.stdout.write(`Kept ${work}\n`);
    else rmSync(work, { recursive: true, force: true });
  }
}

smoke();
