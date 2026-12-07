import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // The integration test files share one database and reset it before every test, so run files one at a time.
    fileParallelism: false,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5434/fena_orders_test',
    },
  },
});
