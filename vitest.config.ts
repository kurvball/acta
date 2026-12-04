import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: '@kurvball/acta/claude-code', replacement: here('./src/claude-code/index.ts') },
      { find: '@kurvball/acta/agent-sdk', replacement: here('./src/agent-sdk/index.ts') },
      { find: '@kurvball/acta/messages', replacement: here('./src/messages/index.ts') },
      { find: '@kurvball/acta/otel', replacement: here('./src/otel/index.ts') },
      { find: '@kurvball/acta/snapshots', replacement: here('./src/snapshots/index.ts') },
      { find: '@kurvball/acta/markdown', replacement: here('./src/markdown/index.ts') },
      { find: /^@kurvball\/acta$/, replacement: here('./src/index.ts') },
    ],
  },
  test: {
    testTimeout: 30_000,
    hookTimeout: 30_000,
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'test/**/*.test.ts', 'docs/scripts/**/*.test.ts'],
  },
});
