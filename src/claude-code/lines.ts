import { docFromMarkdown } from '../markdown/markdown.ts';
import type { Doc, StepFile, Usage } from '../record/model.ts';
import { blocks, originalOf, record, text, type Json } from './tools.ts';

export const EXIT = /^Exit code (\d+)/;
export const RESULT_REASONS: Record<string, string> = {
  error_max_turns: 'max-turns',
  error_max_budget_usd: 'budget',
  error_during_execution: 'error',
};
export const STOP_REASONS: Record<string, string> = { refusal: 'refusal' };

export function usageOf(message: Json): Usage | null {
  const raw = record(message.usage);
  if (!raw) return null;
  const count = (key: string): number | undefined =>
    typeof raw[key] === 'number' ? (raw[key] as number) : undefined;
  const base = count('input_tokens');
  const read = count('cache_read_input_tokens');
  const write = count('cache_creation_input_tokens');
  const output = count('output_tokens');
  const usage: Usage = {};
  if (base !== undefined || read !== undefined || write !== undefined)
    usage.input = (base ?? 0) + (read ?? 0) + (write ?? 0);
  if (output !== undefined) usage.output = output;
  if (read !== undefined) usage.cacheRead = read;
  if (write !== undefined) usage.cacheWrite = write;
  return usage;
}

export function filesOf(tool: string, input: Json, line: Json): StepFile[] | undefined {
  const path = text(input.file_path) || text(input.notebook_path);
  if (!path || !['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return undefined;
  const result = record(line.toolUseResult);
  const hunks = Array.isArray(result?.structuredPatch) ? (result.structuredPatch as unknown[]) : [];
  let added = 0;
  let removed = 0;
  for (const hunk of hunks)
    for (const row of (record(hunk)?.lines as unknown[] | undefined) ?? []) {
      if (typeof row !== 'string') continue;
      if (row.startsWith('+')) added += 1;
      else if (row.startsWith('-')) removed += 1;
    }
  const created = tool === 'Write' && text(result?.type) === 'create';
  const content = text(input.content);
  if (created && hunks.length === 0)
    added = content === '' ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0);
  return [
    {
      path,
      change: created ? 'added' : 'changed',
      ...((hunks.length > 0 || created) && { added, removed }),
    },
  ];
}

export const INTERRUPTED = /^\[Request interrupted by user/;
const WRAPPER =
  /<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr)>[\s\S]*?<\/\1>/g;

export function personText(content: unknown): { said: string; images: number } {
  if (typeof content === 'string') return { said: content.replace(WRAPPER, '').trim(), images: 0 };
  const parts = blocks(content);
  const said = parts
    .filter((block) => block.type === 'text')
    .map((block) => text(block.text))
    .join('\n\n')
    .replace(WRAPPER, '')
    .trim();
  return { said, images: parts.filter((block) => block.type === 'image').length };
}

export const fileName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

export function previousOf(path: string, line: Json): Doc | undefined {
  const original = originalOf(line);
  return original === null ? undefined : docFromMarkdown(path, original, fileName(path));
}

const SECOND = 1000;

export function formatElapsed(ms: number): string {
  const whole = Math.max(0, Math.floor(ms / SECOND));
  if (whole < 60) return `${whole}s`;
  if (whole < 3600) return `${Math.floor(whole / 60)}m ${whole % 60}s`;
  return `${Math.floor(whole / 3600)}h ${Math.floor((whole % 3600) / 60)}m`;
}

export function firstModel(lines: unknown[]): string | undefined {
  for (const line of lines) {
    const message = record(record(line)?.message);
    if (record(line)?.type === 'assistant' && text(message?.model)) return text(message?.model);
  }
  return undefined;
}

export function lastTitle(lines: unknown[]): string | undefined {
  const all = lines.map((line) => record(line));
  const custom = all.findLast((line) => line?.type === 'custom-title' && text(line.customTitle));
  if (custom) return text(custom.customTitle);
  const named = all.findLast((line) => line?.type === 'ai-title' && text(line.aiTitle));
  return named ? text(named.aiTitle) : undefined;
}
