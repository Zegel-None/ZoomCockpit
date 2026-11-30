export default {
  test: {
    pool: 'forks',
    setupFiles: ['./tests/vitest-teardown.mjs'],
    testTimeout: 30000,
    hookTimeout: 30000,
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/node-runner/**']
  }
};

