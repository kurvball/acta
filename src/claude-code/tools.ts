import type { Choice, StepKind } from '../record/model.ts';

export type Json = Record<string, unknown>;

const KINDS: Record<string, StepKind> = {
  Read: 'read',
  NotebookRead: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Grep: 'search',
  Glob: 'search',
  LS: 'search',
  ToolSearch: 'search',
  Bash: 'command',
  BashOutput: 'command',
  KillShell: 'command',
  WebFetch: 'web',
  WebSearch: 'web',
  TodoWrite: 'note',
  AskUserQuestion: 'note',
  ExitPlanMode: 'note',
  Agent: 'tool',
  Task: 'tool',
};

export const SUB_AGENT_TOOLS = new Set(['Agent', 'Task']);
export const MARKDOWN_FILE = /\.(md|mdx|markdown)$/i;

export const record = (value: unknown): Json | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');
export const blocks = (content: unknown): Json[] =>
  Array.isArray(content) ? content.map(record).filter((block): block is Json => block !== null) : [];

export function shortPath(path: string, cwd: string): string {
  const folder = cwd.replace(/[\\/]+$/, '');
  if (folder && (path.startsWith(`${folder}/`) || path.startsWith(`${folder}\\`)))
    return path.slice(folder.length + 1);
  return path;
}

export function firstLine(value: string, max = 80): string {
  const line = value.split('\n').find((part) => part.trim() !== '') ?? '';
  const trimmed = line.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

export function stepKindOf(tool: string): StepKind {
  return KINDS[tool] ?? 'tool';
}

export function stepLabelOf(tool: string, input: Json, cwd = ''): string {
  const path = shortPath(text(input.file_path) || text(input.notebook_path) || text(input.path), cwd);
  switch (tool) {
    case 'Read':
    case 'NotebookRead':
      return `Read ${path}`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Edited ${path}`;
    case 'Write':
      return `Wrote ${path}`;
    case 'Grep':
      return `Searched for “${firstLine(text(input.pattern), 60)}”`;
    case 'Glob':
      return `Found files matching ${firstLine(text(input.pattern), 60)}`;
    case 'LS':
      return `Listed ${path}`;
    case 'Bash':
      return `Ran ${firstLine(text(input.description) || text(input.command))}`;
    case 'WebFetch':
      return `Fetched ${firstLine(text(input.url))}`;
    case 'WebSearch':
      return `Searched the web for “${firstLine(text(input.query), 60)}”`;
    case 'TodoWrite':
      return 'Updated the to-do list';
    case 'AskUserQuestion':
      return 'Asked you a question';
    case 'ExitPlanMode':
      return 'Asked you to approve the approach';
    case 'Agent':
    case 'Task':
      return `Asked a sub-agent: ${firstLine(text(input.description) || text(input.prompt), 60)}`;
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
      return mcp ? `Used ${mcp[2]} (${mcp[1]})` : `Used ${tool}`;
    }
  }
}

export function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return blocks(content)
    .map((block) => text(block.text))
    .filter(Boolean)
    .join('\n');
}

export function clipped(raw: string, lines = 40, chars = 4000): string {
  const all = raw.split('\n');
  const short = all.length > lines ? [...all.slice(0, lines), '…'].join('\n') : raw;
  return short.length > chars ? `${short.slice(0, chars)}…` : short;
}

export function refusedIn(line: Json, block: Json): boolean {
  const decision = record(line.permissionDecision);
  if (decision && decision.decision === 'deny') return true;
  const said = typeof line.toolUseResult === 'string' ? line.toolUseResult : resultText(block.content);
  return /^(User rejected|The user doesn['’]t want to proceed with this tool use)/i.test(said.trim());
}

export interface Question {
  says: string;
  choices: Choice[];
}

export function questionsIn(input: Json): Question[] {
  const questions = Array.isArray(input.questions) ? input.questions.map(record) : [];
  return questions
    .filter((question): question is Json => question !== null && text(question.question) !== '')
    .map((question) => ({
      says: text(question.question),
      choices: (Array.isArray(question.options) ? question.options.map(record) : [])
        .filter((option): option is Json => option !== null && text(option.label) !== '')
        .map((option, i) => ({ id: `${i + 1}`, label: text(option.label) })),
    }));
}

export function answersIn(line: Json, block: Json): Record<string, string> {
  const result = record(line.toolUseResult);
  const given = record(result?.answers);
  if (given) {
    return Object.fromEntries(Object.entries(given).map(([question, answer]) => [question, text(answer)]));
  }
  const found: Record<string, string> = {};
  for (const match of resultText(block.content).matchAll(/"([^"]+)"\s*=\s*"([^"]*)"/g))
    found[match[1]!] = match[2]!;
  return found;
}

export function originalOf(line: Json): string | null {
  const original = record(line.toolUseResult)?.originalFile;
  return typeof original === 'string' ? original : null;
}

export function editedText(line: Json, input: Json): string | null {
  const original = record(line.toolUseResult)?.originalFile;
  if (typeof original !== 'string') return null;
  const edits = Array.isArray(input.edits) ? input.edits.map(record) : [input];
  let next = original;
  for (const edit of edits) {
    if (!edit) continue;
    const from = text(edit.old_string);
    const to = text(edit.new_string);
    if (from === '') return null;
    next = edit.replace_all === true ? next.split(from).join(to) : next.replace(from, () => to);
  }
  return next;
}
