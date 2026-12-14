import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    globals: true,
    // The CLI runs as a child process per call; under coverage a multi-step
    // test (create, wait, read, delete) can pass 5 s on a slow runner.
    testTimeout: 20000,
    include: ['tests/integration/**/*.test.ts']
  }
});
