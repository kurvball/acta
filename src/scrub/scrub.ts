export interface Scrubbed {
  paths: number;
  emails: number;
  secrets: number;
}

const SECRET = '[secret]';
const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}/g,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s:@/]{1,64}:[^\s@/]{1,128}@/gi;
const KEYWORD = 'SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|ACCESS_KEY|CREDENTIALS?';
const ASSIGNED = new RegExp(
  `(["']?)\\b([A-Za-z0-9_]{0,40}(?:${KEYWORD})[A-Za-z0-9_]{0,20})\\1(\\s{0,4}[=:]\\s{0,4})(["']?)([^\\s"'\`,;]{8,256})\\4`,
  'gi',
);
const SCHEME_AUTH = /\b(Bearer|Basic)(\s+)([A-Za-z0-9._~+/-]{8,}=*)/g;
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}([A-Za-z]{2,24})\b/g;
const FILE_ENDINGS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'ico',
  'css',
  'js',
  'mjs',
  'ts',
  'tsx',
  'json',
  'md',
  'txt',
  'html',
  'pdf',
]);
const HOMES: RegExp[] = [
  /\/home\/[^/\\\s"'`:]{1,64}/g,
  /\/Users\/[^/\\\s"'`:]{1,64}/g,
  /\b[A-Za-z]:[\\/]Users[\\/][^/\\\s"'`]{1,64}/g,
];
const WEB_ADDRESS = /(https?:\/\/[^\s"'`<>]+)/;
const PROJECT_FOLDER = /(?<=[/\\])([A-Za-z]-)?-(?:home|Users)-[A-Za-z0-9._]{1,64}(?=[-/\\]|$)/g;

const looksSecret = (value: string): boolean => /\d/.test(value) || value.length >= 20;

export const noneScrubbed = (): Scrubbed => ({ paths: 0, emails: 0, secrets: 0 });

export function scrubText(text: string, counts: Scrubbed = noneScrubbed()): string {
  let out = text;
  const secret = () => {
    counts.secrets += 1;
    return SECRET;
  };
  for (const pattern of SECRETS) out = out.replace(pattern, secret);
  out = out.replace(URL_CREDENTIALS, (_whole, scheme: string) => `${scheme}${secret()}@`);
  out = out.replace(
    ASSIGNED,
    (whole, quote: string, name: string, between: string, valueQuote: string, value: string) =>
      looksSecret(value) ? `${quote}${name}${quote}${between}${valueQuote}${secret()}${valueQuote}` : whole,
  );
  out = out.replace(SCHEME_AUTH, (whole, scheme: string, space: string, value: string) =>
    looksSecret(value) ? `${scheme}${space}${secret()}` : whole,
  );
  out = out.replace(EMAIL, (whole, ending: string) => {
    if (FILE_ENDINGS.has(ending.toLowerCase())) return whole;
    counts.emails += 1;
    return '[email]';
  });
  out = out
    .split(WEB_ADDRESS)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      let local = part;
      for (const pattern of HOMES) {
        local = local.replace(pattern, () => {
          counts.paths += 1;
          return '~';
        });
      }
      return local;
    })
    .join('');
  out = out.replace(PROJECT_FOLDER, (_whole, drive: string | undefined) => {
    counts.paths += 1;
    return `${drive ?? ''}-~`;
  });
  return out;
}

export function scrubJson<T>(value: T, counts: Scrubbed = noneScrubbed()): T {
  if (typeof value === 'string') return scrubText(value, counts) as T;
  if (Array.isArray(value)) return value.map((item: unknown) => scrubJson(item, counts)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = scrubJson(item, counts);
    return out as T;
  }
  return value;
}
