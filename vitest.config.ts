import 'dotenv/config';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/twiggy_test',
      SIM_STEP_SECONDS: '1',
      HIGH_VALUE_THRESHOLD: '2000',
      LLM_API_KEY: 'test-key-not-used',
    },
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
