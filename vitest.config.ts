import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['shared/src/**/*.test.ts', 'server/src/**/*.test.ts', 'mcp/src/**/*.test.ts', 'web/src/**/*.test.{ts,tsx}'],
    environmentMatchGlobs: [['web/src/**', 'jsdom']],
  },
});
