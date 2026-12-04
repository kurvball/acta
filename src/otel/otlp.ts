export type AnyValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: AnyValue[] } };

export interface KeyValue {
  key: string;
  value: AnyValue;
}

export interface SpanEvent {
  timeUnixNano: string;
  name: string;
  attributes: KeyValue[];
}

export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: KeyValue[];
  events?: SpanEvent[];
  status?: { code: number; message?: string };
}

export interface Otlp {
  resourceSpans: {
    resource?: { attributes: KeyValue[] };
    scopeSpans: { scope?: { name: string; version?: string }; spans: Span[] }[];
  }[];
}

export const SPAN_KIND = { internal: 1, client: 3 } as const;
export const STATUS = { unset: 0, ok: 1, error: 2 } as const;

export function valueOf(value: unknown): AnyValue | null {
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number')
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) {
    const values = value.map(valueOf).filter((each): each is AnyValue => each !== null);
    return { arrayValue: { values } };
  }
  return null;
}

export function attributes(entries: Record<string, unknown>): KeyValue[] {
  return Object.entries(entries).flatMap(([key, raw]) => {
    const value = raw === undefined ? null : valueOf(raw);
    return value ? [{ key, value }] : [];
  });
}

export function plainOf(value: AnyValue | undefined): unknown {
  if (!value) return undefined;
  if ('stringValue' in value) return value.stringValue;
  if ('intValue' in value) return Number(value.intValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('boolValue' in value) return value.boolValue;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(plainOf);
  return undefined;
}

export function read(list: KeyValue[] | undefined): Record<string, unknown> {
  return Object.fromEntries((list ?? []).map((each) => [each.key, plainOf(each.value)]));
}

export function nanos(at: string): string {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? '0' : `${BigInt(ms) * 1_000_000n}`;
}

export function timeOf(nano: string | undefined): string {
  try {
    const ms = Number(BigInt(nano ?? '0') / 1_000_000n);
    return new Date(Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? ms : 0).toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

function fnv(text: string, seed: bigint): bigint {
  let hash = 0xcbf29ce484222325n ^ seed;
  for (const unit of new TextEncoder().encode(text)) {
    hash ^= BigInt(unit);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash;
}

export const spanIdOf = (text: string): string => fnv(text, 0n).toString(16).padStart(16, '0');

export const traceIdOf = (text: string): string =>
  `${fnv(text, 1n).toString(16).padStart(16, '0')}${fnv(text, 2n).toString(16).padStart(16, '0')}`;
