import type { RunEvent, RunRecord } from '../../src/record/events.ts';
import { agentSdkReader, type AgentSdkReader } from '../../src/agent-sdk/agent-sdk.ts';

export const at = (second: number) => `2026-01-15T12:00:${String(second).padStart(2, '0')}.000Z`;
export let made = 0;
export const session = {
  session_id: 's1',
  get uuid() {
    made += 1;
    return `u${made}`;
  },
};

export const init = {
  ...session,
  type: 'system',
  subtype: 'init',
  cwd: '/home/robin/shop',
  model: 'claude-opus-5-5',
  claude_code_version: '2.1.0',
};
export const said = (id: string, content: object[], extra: object = {}) => ({
  ...session,
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id, role: 'assistant', model: 'claude-opus-5-5', content, ...extra },
});
export const call = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input });
export const result = (id: string, content: string, extra: object = {}, parent: string | null = null) => ({
  ...session,
  type: 'user',
  parent_tool_use_id: parent,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] },
});
export const usage = { input_tokens: 10, output_tokens: 5 };

export function recorded(script: (reader: AgentSdkReader) => RunEvent[][]): RunRecord {
  const reader = agentSdkReader();
  const events = script(reader).flat();
  return { version: 1, source: reader.source, events };
}

export const tidy = recorded((reader) => [
  reader.prompt('Tidy the shop folder', [], at(0)),
  reader.read(init, at(1)),
  reader.read(
    said('m1', [
      { type: 'text', text: 'Let me plan.' },
      call('call-todo', 'TodoWrite', {
        todos: [
          { content: 'Read the notes', status: 'in_progress', activeForm: 'Reading the notes' },
          { content: 'Remove old logs', status: 'pending', activeForm: 'Removing old logs' },
        ],
      }),
    ]),
    at(2),
  ),
  reader.read(result('call-todo', 'Todos updated'), at(3)),
  reader.read(said('m2', [call('call-rm', 'Bash', { command: 'rm -rf logs' })]), at(4)),
  reader.asked(
    {
      id: 'req-1',
      tool: 'Bash',
      toolUseID: 'call-rm',
      input: { command: 'rm -rf logs' },
      decisionReason: 'It removes files',
      suggestions: [
        { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' },
      ],
    },
    at(5),
  ),
  reader.answered('req-1', { behavior: 'deny', message: 'Keep the logs' }, at(6)),
  reader.read(result('call-rm', 'Keep the logs', { is_error: true }), at(6)),
  reader.read(said('m3', [call('call-curl', 'Bash', { command: 'curl example.com' })]), at(7)),
  reader.read(
    {
      ...session,
      type: 'system',
      subtype: 'permission_denied',
      tool_name: 'Bash',
      tool_use_id: 'call-curl',
      decision_reason_type: 'rule',
      message: 'Denied by a rule',
    },
    at(8),
  ),
  reader.read(result('call-curl', 'Denied by a rule', { is_error: true }), at(8)),
  reader.read(
    said('m4', [
      call('call-ask', 'AskUserQuestion', {
        questions: [
          { question: 'Which logs go?', options: [{ label: 'Old' }, { label: 'All' }], multiSelect: false },
        ],
      }),
    ]),
    at(9),
  ),
  reader.read(
    { ...result('call-ask', 'Answered'), tool_use_result: { answers: { 'Which logs go?': 'Old' } } },
    at(10),
  ),
  reader.checkpoint('cp-1', ['logs/old.log'], at(11)),
  reader.read(
    said('m5', [
      call('call-task', 'Task', {
        description: 'Check the notes',
        prompt: 'Read notes.md',
        subagent_type: 'Explore',
      }),
    ]),
    at(12),
  ),
  reader.read(
    {
      ...session,
      type: 'user',
      parent_tool_use_id: 'call-task',
      message: { role: 'user', content: 'Read notes.md' },
    },
    at(12),
  ),
  reader.read(
    {
      ...said('m6', [{ type: 'text', text: 'The notes are fine.' }], { stop_reason: 'end_turn', usage }),
      parent_tool_use_id: 'call-task',
    },
    at(13),
  ),
  reader.read(result('call-task', 'The notes are fine.'), at(14)),
  reader.read(
    said('m7', [{ type: 'text', text: 'Done: the old logs stay.' }], { stop_reason: 'end_turn', usage }),
    at(15),
  ),
  reader.read({ ...session, type: 'result', subtype: 'success', is_error: false }, at(16)),
  reader.restored('cp-1', at(17)),
  reader.end(at(18)),
]);
