import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 配置文件放在 dev/，测试仍以课程目录为根
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: {
    // 页面在真实的浏览器里运行，测试代码只负责操作它
    environment: 'node',
    include: ['**/*.test.{ts,tsx}'],
    // 每条要求用自己的窗口，三条一起判，省下等待的时间
    maxConcurrency: 3,
  },
});
