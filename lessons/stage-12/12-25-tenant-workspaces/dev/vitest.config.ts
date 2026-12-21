import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const target = process.env['LESSON_TARGET'];

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: {
    fs: {
      allow: [fileURLToPath(new URL('../../../..', import.meta.url)), ...(target ? [target] : [])],
    },
  },
  test: {
    environment: 'node',
    include: ['**/*.test.ts'],
  },
});
