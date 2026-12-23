import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

// Component tests only: `*.test.ts` files run under node:test.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      include: ['app/**/*.test.tsx'],
      setupFiles: ['app/components/testing/setup.ts'],
    },
  }),
);
