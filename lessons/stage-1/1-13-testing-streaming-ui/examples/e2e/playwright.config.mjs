import { defineConfig } from '@playwright/test';

/**
 * 端到端测试的配置。它不在仓库的依赖里，也不进判题：在仓库外单独装 @playwright/test，
 * 把这两个文件复制过去运行，做法见课文「端到端测试」一节。
 * 被测的是 1.7 的示例页：先在另一个终端运行 pnpm lesson demo 1.7。
 */
export default defineConfig({
  testDir: '.',
  // 真实的浏览器、开发服务器和模拟模型一起跑，比组件测试慢得多，单个测试给 30 秒
  timeout: 30_000,
  // 同一个模拟模型，测试一个接一个跑，互不干扰
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.CHAT_URL ?? 'http://localhost:5173',
    // 用本机已装的 Chrome，不用另外下载浏览器
    channel: 'chrome',
  },
});
