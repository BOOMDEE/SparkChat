import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
    }),
  ],
  test: {
    include: ['tests/**/*.test.ts', 'src/client/**/*.test.tsx', 'src/worker/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
