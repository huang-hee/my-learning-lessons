import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { searchForWorkspaceRoot } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 配置文件放在 dev/，测试仍以课程目录为根
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    fs: {
      // 被测代码可能不在仓库里（如自动检查时的临时目录），要显式允许读取
      allow: [
        searchForWorkspaceRoot(process.cwd()),
        ...(process.env.LESSON_TARGET ? [process.env.LESSON_TARGET] : []),
      ],
    },
  },
  test: {
    environment: 'jsdom',
    include: ['**/*.test.{ts,tsx}'],
    // 判题用例之间不共享替换过的 fetch
    unstubGlobals: true,
  },
});
