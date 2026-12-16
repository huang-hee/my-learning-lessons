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
    // 判题自己给每一步设了等待上限，到了会给出具体原因；这里放宽测试工具的总上限，免得它先到点只报「超时」
    testTimeout: 60_000,
  },
});
