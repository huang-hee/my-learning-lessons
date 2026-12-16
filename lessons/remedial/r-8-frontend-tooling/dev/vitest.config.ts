import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 配置文件放在 dev/，测试仍以课程目录为根
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: {
    // 判题从使用方的角度检查构建产物，不渲染页面，用 Node 环境
    environment: 'node',
    include: ['**/*.test.ts'],
    // 每条要求读的是 beforeAll 里那一次构建的结果，本身很快
    testTimeout: 10_000,
  },
});
