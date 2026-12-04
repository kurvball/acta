import { describe, expect, it } from 'vitest';
import { validRecord, errorsOf } from '../../test/schema.ts';
import { replay } from '../record/reduce.ts';
import { agentSdkReader } from './agent-sdk.ts';
import { at, call, session, init, said, recorded, tidy, usage } from '../../test/records/agent-sdk.ts';

describe('the Agent SDK stream reader', () => {
  it('writes a valid record that names the stream as its source', () => {
    expect(validRecord(tidy), errorsOf(validRecord)).toBe(true);
    expect(tidy.source).toEqual({ kind: 'agent-sdk', version: '2.1.0', session: 's1' });
  });

  it('takes the prompt from the host, and the run’s folder and model from the stream', () => {
    const model = replay(tidy);
    expect(model.runs[0]).toMatchObject({ id: 's1', cwd: '~/shop', model: 'claude-opus-5-5', state: 'done' });
    expect(model.turns[0]).toMatchObject({
      speaker: { kind: 'person', name: 'You' },
      text: 'Tidy the shop folder',
    });
  });

  it('opens the host’s permission ask, and refuses the step a person denied and the one a rule denied', () => {
    const model = replay(tidy);
    const asks = model.asks.filter((ask) => ask.kind === 'permission');
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({
      id: 'req-1',
      step: 'call-rm',
      tool: 'Bash',
      why: 'It removes files',
      state: 'answered',
      answer: { choice: 'deny', text: 'Keep the logs' },
    });
    expect(asks[0]?.suggestions).toHaveLength(1);
    const steps = model.turns[1]!.steps;
    expect(steps.find((step) => step.id === 'call-rm')).toMatchObject({ state: 'refused' });
    expect(steps.find((step) => step.id === 'call-curl')).toMatchObject({ state: 'refused', reason: 'rule' });
  });

  it('records the question with its answer, the todo list, and the checkpoint with its rewind', () => {
    const model = replay(tidy);
    expect(model.asks.find((ask) => ask.kind === 'question')).toMatchObject({
      says: 'Which logs go?',
      state: 'answered',
      answer: { choice: '1' },
    });
    expect(model.runs[0]?.todos).toEqual([
      { text: 'Read the notes', state: 'working', doing: 'Reading the notes' },
      { text: 'Remove old logs', state: 'pending', doing: 'Removing old logs' },
    ]);
    expect(model.runs[0]?.checkpoints).toEqual([
      { id: 'cp-1', files: ['logs/old.log'], at: at(11), restored: at(17) },
    ]);
  });

  it('reads a sub-agent’s messages into the run its call started', () => {
    const model = replay(tidy);
    expect(model.runs[1]).toMatchObject({
      id: 's1/call-task',
      title: 'Check the notes',
      parent: 's1',
      state: 'done',
    });
    const own = model.turns.filter((turn) => turn.run === 's1/call-task');
    expect(own.map((turn) => [turn.speaker.kind, turn.text])).toEqual([
      ['agent', 'Read notes.md'],
      ['agent', 'The notes are fine.'],
    ]);
  });

  it('stops the turn and the run an interrupt stopped', () => {
    const record = recorded((reader) => [
      reader.prompt('Count to a million', [], at(0)),
      reader.read(init, at(1)),
      reader.read(said('m1', [{ type: 'text', text: 'One, two' }]), at(2)),
      reader.interrupted(at(3)),
      reader.read({ ...session, type: 'result', subtype: 'error_during_execution', is_error: true }, at(4)),
    ]);
    const model = replay(record);
    expect(model.turns[1]).toMatchObject({ state: 'stopped', reason: 'interrupted' });
    expect(model.runs[0]).toMatchObject({ state: 'stopped', reason: 'interrupted' });
  });

  it('asks for input when a server asks, and records compaction', () => {
    const record = recorded((reader) => [
      reader.read(init, at(1)),
      reader.asked({ kind: 'input', id: 'el-1', message: 'Which region?', serverName: 'deploy' }, at(2)),
      reader.answered('el-1', { action: 'accept', content: { region: 'eu' } }, at(3)),
      reader.read(
        {
          ...session,
          type: 'system',
          subtype: 'compact_boundary',
          compact_metadata: { trigger: 'auto', pre_tokens: 180000, post_tokens: 20000 },
        },
        at(4),
      ),
    ]);
    const model = replay(record);
    expect(model.asks[0]).toMatchObject({
      kind: 'input',
      from: 'deploy',
      says: 'Which region?',
      answer: { choice: 'accept' },
    });
    expect(model.asks[0]?.answer?.input).toBeUndefined();
    expect(model.runs[0]?.compactions).toEqual([
      { trigger: 'auto', before: 180000, after: 20000, at: at(4) },
    ]);
  });

  it('streams partial text only on request, and the whole block replaces it', () => {
    const reader = agentSdkReader({ partial: true });
    const delta = (text: string) => ({
      ...session,
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    });
    const events = [
      reader.read(init, at(1)),
      reader.read(
        {
          ...session,
          type: 'stream_event',
          parent_tool_use_id: null,
          event: { type: 'message_start', message: { id: 'm1' } },
        },
        at(2),
      ),
      reader.read(delta('Hel'), at(2)),
      reader.read(delta('lo'), at(3)),
    ].flat();
    expect(replay(events).turns[0]).toMatchObject({ text: '', streaming: 'Hello' });
    events.push(...reader.read(said('m1', [{ type: 'text', text: 'Hello' }]), at(4)));
    const turn = replay(events).turns[0]!;
    expect(turn.text).toBe('Hello');
    expect(turn.streaming).toBeUndefined();
    const quiet = agentSdkReader();
    expect(
      [quiet.read(init, at(1)), quiet.read(delta('Hel'), at(2))]
        .flat()
        .some((event) => event.type === 'turn.text'),
    ).toBe(false);
  });

  it('waits for the step before opening an ask asked early, and records "always allow"', () => {
    const record = recorded((reader) => [
      reader.read(init, at(1)),
      reader.read(
        said('m1', [call('call-task', 'Task', { description: 'Look', prompt: 'Look around' })]),
        at(2),
      ),
      reader.asked(
        {
          id: 'req-2',
          tool: 'Bash',
          toolUseID: 'call-ls',
          agentID: 'agent-1',
          input: { command: 'ls' },
          suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }] }],
        },
        at(3),
      ),
      reader.read(
        { ...said('m2', [call('call-ls', 'Bash', { command: 'ls' })]), parent_tool_use_id: 'call-task' },
        at(4),
      ),
      reader.answered('req-2', { behavior: 'allow', updatedPermissions: [{ type: 'addRules' }] }, at(5)),
    ]);
    const ask = replay(record).asks[0];
    expect(ask).toMatchObject({
      run: 's1/call-task',
      step: 'call-ls',
      asked: at(3),
      answer: { choice: 'always' },
    });
    expect(ask?.choices.map((choice) => choice.id)).toEqual(['allow', 'always', 'deny']);
  });

  it('starts the run at a held prompt’s time, ignores what streams after an interrupt, and shows a URL it asked to open', () => {
    const record = recorded((reader) => [
      reader.prompt('Go', [], at(0)),
      reader.read(init, at(2)),
      reader.read(said('m1', [{ type: 'text', text: 'Going' }]), at(3)),
      reader.interrupted(at(4)),
      reader.read(said('m2', [{ type: 'text', text: 'still going' }]), at(5)),
      reader.read({ ...session, type: 'result', subtype: 'error_during_execution', is_error: true }, at(6)),
      reader.asked(
        { kind: 'input', id: 'el-2', message: 'Sign in', mode: 'url', url: 'https://example.com/login' },
        at(7),
      ),
    ]);
    const model = replay(record);
    expect(model.runs[0]?.started).toBe(at(0));
    expect(model.turns[0]).toMatchObject({ started: at(0), text: 'Go' });
    expect(model.turns.map((turn) => turn.text)).toEqual(['Go', 'Going']);
    expect(model.asks[0]?.says).toBe('Sign in\nhttps://example.com/login');
  });

  it('writes the role a run was told, and a prompt’s own speaker', () => {
    const told = {
      role: { id: 'builder', version: 2, hash: 'a'.repeat(64) },
      rendering: 'b'.repeat(64),
      target: 'agent-sdk',
    };
    const reader = agentSdkReader({ told });
    const events = [
      reader.prompt('Start the next item', { speaker: { kind: 'system', name: 'Host' }, at: at(0) }),
      reader.read(init, at(1)),
    ].flat();
    const model = replay(events);
    expect(model.runs[0]?.told).toEqual(told);
    expect(model.turns[0]).toMatchObject({
      speaker: { kind: 'system', name: 'Host' },
      text: 'Start the next item',
    });
  });

  it('writes one usage per response, however many content blocks it streams', () => {
    const block = (text: string) =>
      said('m1', [{ type: 'text', text }], {
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 5 },
      });
    const record = recorded((reader) => [
      reader.read(init, at(1)),
      reader.read(block('One.'), at(2)),
      reader.read(block('Two.'), at(3)),
    ]);
    expect(record.events.filter((event) => event.type === 'turn.usage')).toHaveLength(1);
  });

  it('resumes a record after a restart: one run, what was cut off ended, and new turns that don’t collide', () => {
    const first = agentSdkReader();
    const before = [
      first.prompt('Tidy the shop folder', [], at(0)),
      first.read(init, at(1)),
      first.read(said('m1', [call('call-ls', 'Bash', { command: 'ls' })]), at(2)),
    ].flat();
    const record = { version: 1 as const, source: first.source, events: before };
    const second = agentSdkReader({ resume: record });
    const after = [
      second.prompt('Go on', [], at(5)),
      second.read(init, at(6)),
      second.read(said('m2', [{ type: 'text', text: 'Done.' }], { stop_reason: 'end_turn', usage }), at(7)),
      second.read({ ...session, type: 'result', subtype: 'success', is_error: false }, at(8)),
    ].flat();
    const whole = { ...record, events: [...before, ...after] };
    expect(validRecord(whole), errorsOf(validRecord)).toBe(true);
    expect(whole.events.filter((event) => event.type === 'run.started')).toHaveLength(1);
    const model = replay(whole);
    expect(model.turns.map((turn) => [turn.speaker.kind, turn.state, turn.reason ?? ''])).toEqual([
      ['person', 'done', ''],
      ['agent', 'stopped', 'host-restarted'],
      ['person', 'done', ''],
      ['agent', 'done', ''],
    ]);
    expect(model.turns[1]!.steps[0]).toMatchObject({ state: 'failed', reason: 'host-restarted' });
    expect(new Set(model.turns.map((turn) => turn.id)).size).toBe(4);
    expect(model.runs[0]).toMatchObject({ state: 'done' });
    expect(second.source).toEqual(first.source);
  });

  it('resumes at the record’s own time, keeps its folder, and ends what was cut off when it only ends', () => {
    const first = agentSdkReader({ details: true });
    const before = [
      first.prompt('Tidy the shop folder', [], at(0)),
      first.read(init, at(1)),
      first.read(said('m1', [call('call-read', 'Read', { file_path: '/home/robin/shop/notes.md' })]), at(2)),
    ].flat();
    const record = { version: 1 as const, source: first.source, events: before };
    const later = agentSdkReader({ resume: record });
    const after = [
      later.prompt('Go on'),
      later.read(init),
      later.read(said('m2', [call('call-again', 'Read', { file_path: '/home/robin/shop/notes.md' })])),
    ].flat();
    expect(after.every((event) => event.at === at(2))).toBe(true);
    const step = after.find((event) => event.type === 'step.started');
    expect(step?.type === 'step.started' && step.step.label).toBe('Read notes.md');
    const ended = agentSdkReader({ resume: record }).end(at(9));
    expect(ended.map((event) => [event.type, 'reason' in event ? event.reason : ''])).toEqual([
      ['step.ended', 'host-restarted'],
      ['turn.ended', 'host-restarted'],
      ['run.state', 'host-restarted'],
    ]);
  });

  it('numbers a resumed reader’s prompts after the highest the record holds', () => {
    const at0 = at(0);
    const record = {
      version: 1 as const,
      source: { kind: 'agent-sdk' },
      events: [
        { type: 'run.started' as const, at: at0, run: { id: 's1', title: 'Work' } },
        {
          type: 'turn.started' as const,
          at: at0,
          turn: { id: 's1:7', run: 's1', speaker: { kind: 'person' as const, name: 'You' } },
        },
        { type: 'turn.ended' as const, at: at0, turn: 's1:7', state: 'done' as const },
      ],
    };
    const events = agentSdkReader({ resume: record }).prompt('Next', [], at(1));
    const started = events.find((event) => event.type === 'turn.started');
    expect(started?.type === 'turn.started' && started.turn.id).toBe('s1:8');
  });
});
