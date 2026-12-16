import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 配置文件放在 dev/，测试仍以课程目录为根
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: {
    // 判题本身只启动学习者的测试、读结果，不渲染页面；学习者的测试在 learner.vitest.config.ts 里用 jsdom 跑
    environment: 'node',
    include: ['**/*.test.ts'],
  },
});
