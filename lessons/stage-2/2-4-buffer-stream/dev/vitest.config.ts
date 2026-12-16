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
    // 被测代码里没接住的拒绝由判题自己记下、在对应的要求里说明，不让测试工具把整次判题当成出错
    dangerouslyIgnoreUnhandledErrors: true,
    // 判题自己给每次等待设了上限，到了会给出具体原因；这里放宽测试工具的上限，线上机器慢 3～5 倍
    testTimeout: 30_000,
  },
});
