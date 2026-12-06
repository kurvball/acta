import type { RunEvent, RunRecord } from '../../src/record/events.ts';
import { agentSdkReader } from '../../src/agent-sdk/agent-sdk.ts';
import type { Doc, Speaker, Told } from '../../src/record/model.ts';

const at = (minute: number) => `2026-03-02T09:${String(minute).padStart(2, '0')}:00.000Z`;
const robin: Speaker = { kind: 'person', name: 'Robin' };
const sam: Speaker = { kind: 'teammate', name: 'Sam' };
const lead: Speaker = { kind: 'agent', name: 'Lead', onBehalfOf: 'Robin' };
const told: Told = {
  role: { id: 'fixer', version: 3, hash: 'f1'.repeat(32) },
  rendering: 'c2'.repeat(32),
  target: 'agent-sdk',
  turn: 'from-notes',
};

const line = (session: string, uuid: string, fields: object) => ({ session_id: session, uuid, ...fields });
const init = (session: string, uuid: string) =>
  line(session, uuid, {
    type: 'system',
    subtype: 'init',
    cwd: '/home/robin/shop',
    model: 'claude-opus-5-5',
    claude_code_version: '2.1.0',
  });
const said = (session: string, uuid: string, id: string, content: object[], extra: object = {}) =>
  line(session, uuid, {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id, role: 'assistant', model: 'claude-opus-5-5', content, ...extra },
  });
const result = (session: string, uuid: string, id: string, content: string) =>
  line(session, uuid, {
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
  });
const limit = (session: string, uuid: string, info: object) =>
  line(session, uuid, { type: 'rate_limit_event', rate_limit_info: info });
const done = (session: string, uuid: string) =>
  line(session, uuid, { type: 'result', subtype: 'success', is_error: false });
const usage = { input_tokens: 12, output_tokens: 6 };

const notes: Doc = {
  id: 'notes',
  run: 'h1',
  title: 'Path notes',
  kind: 'Memory',
  state: 'ready',
  sections: [
    {
      id: 'totals',
      heading: 'Totals',
      state: 'changed',
      before: 'Totals round per line.',
      blocks: [{ kind: 'text', text: 'Totals round once, at the end.' }],
      changedBy: robin,
    },
  ],
};

export const host: RunRecord = (() => {
  const reader = agentSdkReader({
    title: 'Fix the basket total',
    name: 'Basket total',
    kind: 'fix',
    project: 'shop',
    origin: { run: 'p1', session: 'p1', turn: 'p1:4' },
    told,
  });
  const events: RunEvent[][] = [
    reader.prompt('The basket total is off by a cent.', [], at(0)),
    reader.read(init('h1', 'u1'), at(1)),
    reader.read(
      limit('h1', 'u2', {
        status: 'allowed_warning',
        rateLimitType: 'five_hour',
        utilization: 0.82,
        resetsAt: 1772456400,
        surpassedThreshold: 0.75,
      }),
      at(1),
    ),
    reader.read(
      said('h1', 'u3', 'm1', [
        { type: 'text', text: 'The rounding runs per line.' },
        { type: 'tool_use', id: 'call-test', name: 'Bash', input: { command: 'npm test' } },
      ]),
      at(2),
    ),
    reader.asked(
      { id: 'req-1', tool: 'Bash', toolUseID: 'call-test', input: { command: 'npm test' } },
      {
        at: at(3),
        for: robin,
        consequence: 'The fix waits until the tests have run.',
        goesAhead: at(40),
      },
    ),
    reader.deferred('req-1', at(20), at(4)),
    reader.resumed('req-1', at(6)),
    reader.relayed('req-1', sam, { by: robin, at: at(7) }),
    reader.reminded('req-1', { to: sam, by: robin, at: at(9) }),
    reader.answered('req-1', { behavior: 'allow' }, { speaker: lead, at: at(10) }),
    reader.read(result('h1', 'u4', 'call-test', '12 passed'), at(11)),
    [{ type: 'doc.set', at: at(12), doc: notes }],
    reader.asked(
      { kind: 'input', id: 'try-1', message: 'Try the basket on the preview.', serverName: 'preview' },
      { at: at(13), for: robin, consequence: 'The merge waits on the try.' },
    ),
    reader.withdrawn('try-1', 'merged-untried', at(14)),
    reader.read(
      said('h1', 'u5', 'm2', [{ type: 'text', text: 'The total is right now.' }], {
        stop_reason: 'end_turn',
        usage,
      }),
      at(15),
    ),
    reader.read(done('h1', 'u6'), at(16)),
    reader.fresh({ notes: 'The basket total rounds once. Next: the receipt.', at: at(17) }),
    reader.prompt('Print the receipt with the new total.', [], at(18)),
    reader.read(init('h2', 'u7'), at(19)),
    reader.read(
      limit('h2', 'u8', {
        status: 'allowed',
        rateLimitType: 'seven_day',
        utilization: 0.4,
        resetsAt: 1772884800,
      }),
      at(19),
    ),
    reader.read(
      said('h2', 'u9', 'm3', [{ type: 'text', text: 'The receipt prints the total.' }], {
        stop_reason: 'end_turn',
        usage,
      }),
      at(20),
    ),
    reader.read(done('h2', 'u10'), at(21)),
    reader.end(at(22)),
  ];
  return { version: 1, source: reader.source, events: events.flat() };
})();
