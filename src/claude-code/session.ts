import type { Origin } from '../record/model.ts';
import { wordOf } from './system.ts';

export interface SessionOptions {
  name?: string;
  kind?: string;
  project?: string;
  origin?: Origin;
}

export function sessionFieldsOf(options: SessionOptions): SessionOptions {
  const kind = wordOf(options.kind);
  return {
    ...(options.name && { name: options.name }),
    ...(kind && { kind }),
    ...(options.project && { project: options.project }),
    ...(options.origin && { origin: options.origin }),
  };
}
