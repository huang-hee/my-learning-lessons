import { fileURLToPath } from 'node:url';
import { searchForWorkspaceRoot } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: {
    fs: {
      allow: [
        searchForWorkspaceRoot(process.cwd()),
        ...(process.env.LESSON_TARGET ? [process.env.LESSON_TARGET] : []),
      ],
    },
  },
  test: {
    environment: 'node',
    include: ['**/*.test.ts'],
  },
});
