import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // A real `window` (window.* timers), as in Obsidian.
    environment: 'happy-dom',
    setupFiles: ['src/test-support/setup.ts'],
  },
  resolve: {
    // The 'obsidian' module has no resolvable entry outside the Obsidian runtime;
    // alias it to a minimal stub so the vault-ops layer can be tested.
    alias: {
      obsidian: fileURLToPath(new URL('./src/test-support/obsidian-stub.ts', import.meta.url)),
    },
  },
});
