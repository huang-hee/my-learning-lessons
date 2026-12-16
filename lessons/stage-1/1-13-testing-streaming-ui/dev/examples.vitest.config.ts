import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// 课文里讲解用的测试示例：pnpm exec vitest run --config dev/examples.vitest.config.ts
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  test: {
    environment: 'jsdom',
    include: ['examples/*.test.tsx'],
    unstubGlobals: true,
    // 示例里有故意卡住的测试，1 秒就判超时，不用干等
    testTimeout: 1_000,
  },
});
