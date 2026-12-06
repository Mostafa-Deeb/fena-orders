import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5434/fena_orders_test',
    },
  },
});
