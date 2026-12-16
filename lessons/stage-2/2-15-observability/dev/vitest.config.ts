import { fileURLToPath } from 'node:url';
import { searchForWorkspaceRoot } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 配置文件放在 dev/，测试仍以课程目录为根
  root: fileURLToPath(new URL('..', import.meta.url)),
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
    environment: 'node',
    include: ['**/*.test.ts'],
    // 判题里要起本地的工具服务、真的发 HTTP 请求；线上运行器比本机慢几倍，默认 5 秒的限时不够
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
