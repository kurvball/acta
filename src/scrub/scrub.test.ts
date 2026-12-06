import { describe, expect, it } from 'vitest';
import { noneScrubbed, scrubJson, scrubText } from './scrub.ts';

const made = (prefix: string, length: number) =>
  `${prefix}${'x7Q2'.repeat(Math.ceil(length / 4)).slice(0, length)}`;

describe('scrubText', () => {
  it('replaces tokens of known shapes, whatever surrounds them', () => {
    const shapes = [
      made(['sk', 'ant', 'api03-'].join('-'), 40),
      made(['gh', 'p_'].join(''), 36),
      made(['github', 'pat_'].join('_'), 60),
      made(['AK', 'IA'].join(''), 16).toUpperCase(),
      made(['xox', 'b-'].join(''), 24),
      `${made(['ey', 'J'].join(''), 20)}.${made('', 20)}.${made('', 20)}`,
      ['-----BEGIN', 'PRIVATE KEY-----\nabc\n-----END', 'PRIVATE KEY-----'].join(' '),
    ];
    for (const shape of shapes) {
      const counts = noneScrubbed();
      expect(scrubText(`before ${shape} after`, counts)).toBe('before [secret] after');
      expect(counts.secrets).toBe(1);
    }
  });

  it('replaces a secret given to a name that says it is one, and a bearer token', () => {
    const counts = noneScrubbed();
    expect(scrubText('export API_TOKEN=made-up-token-for-tests && run', counts)).toBe(
      'export API_TOKEN=[secret] && run',
    );
    expect(scrubText('password: "hunter2hunter2"', counts)).toBe('password: "[secret]"');
    expect(scrubText('Authorization: Bearer abcdefghijklmnop1234', counts)).toBe(
      'Authorization: Bearer [secret]',
    );
    expect(counts.secrets).toBe(3);
  });

  it('replaces email addresses and home folders, and leaves the rest', () => {
    const counts = noneScrubbed();
    expect(scrubText('robin@example.com wrote /home/robin/shop/a.ts and /Users/ada/x', counts)).toBe(
      '[email] wrote ~/shop/a.ts and ~/x',
    );
    expect(scrubText('C:\\Users\\ada\\shop', counts)).toBe('~\\shop');
    expect(counts).toEqual({ paths: 3, emails: 1, secrets: 0 });
    expect(scrubText('Read apps/web/basket/total.ts')).toBe('Read apps/web/basket/total.ts');
  });

  it('scrubs every string in a JSON value, keys left alone', () => {
    const counts = noneScrubbed();
    const value = { by: 'robin@example.com', list: ['/home/robin/a', 3, null, { deep: 'ok' }] };
    expect(scrubJson(value, counts)).toEqual({ by: '[email]', list: ['~/a', 3, null, { deep: 'ok' }] });
    expect(counts).toEqual({ paths: 1, emails: 1, secrets: 0 });
  });

  it('scrubs quoted keys, a key cut short, credentials in an address, and Basic auth', () => {
    const counts = noneScrubbed();
    const pem = ['-----BEGIN', 'PRIVATE KEY-----\nMIIEv\nQwerty'].join(' ');
    expect(scrubText('{"password": "hunter2hunter2", "api_key": "abc123def456"}', counts)).toBe(
      '{"password": "[secret]", "api_key": "[secret]"}',
    );
    expect(scrubText(`key: ${pem}\n…`, counts)).toBe('key: [secret]');
    expect(scrubText('postgres://admin:pw4321@10.0.0.5/db', counts)).toBe('postgres://[secret]@10.0.0.5/db');
    expect(scrubText('Authorization: Basic dXNlcjpwYXNzd29yZA==', counts)).toBe(
      'Authorization: Basic [secret]',
    );
    expect(counts.secrets).toBe(5);
  });

  it("scrubs the user's name from Claude Code's project folders", () => {
    const counts = noneScrubbed();
    expect(scrubText('~/.claude/projects/-home-jdoe-Documents-app/x.jsonl', counts)).toBe(
      '~/.claude/projects/-~-Documents-app/x.jsonl',
    );
    expect(scrubText('~\\.claude\\projects\\C--Users-jdoe-app\\x.jsonl', counts)).toBe(
      '~\\.claude\\projects\\C--~-app\\x.jsonl',
    );
    expect(counts.paths).toBe(2);
  });

  it('scrubs a home folder however it is written, but not the path of a web address', () => {
    const counts = noneScrubbed();
    const homes = [
      'file:///home/jdoe/app/a.ts',
      'PATH=/usr/bin:/home/jdoe/bin',
      'C:/Users/jdoe/app',
      '/mnt/c/Users/jdoe/x',
      '-I/home/jdoe/inc',
      'cwd:/home/jdoe',
    ];
    for (const home of homes) expect(scrubText(home, counts), home).not.toContain('jdoe');
    expect(counts.paths).toBe(6);
    expect(scrubText('see https://example.com/home/jdoe/profile')).toBe(
      'see https://example.com/home/jdoe/profile',
    );
  });

  it('leaves ordinary text alone', () => {
    const counts = noneScrubbed();
    for (const text of [
      'https://x.com/home/settings',
      'password: required',
      'tokens = response.usage',
      'icon@2x.png',
    ]) {
      expect(scrubText(text, counts)).toBe(text);
    }
    expect(counts).toEqual({ paths: 0, emails: 0, secrets: 0 });
  });

  it('stays fast on long hostile text', () => {
    const start = performance.now();
    scrubText('a.'.repeat(40_000));
    scrubText('%20a'.repeat(20_000));
    scrubText(`TOKEN${'x'.repeat(50_000)}`);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
