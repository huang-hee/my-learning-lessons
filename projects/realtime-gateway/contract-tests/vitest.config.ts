import { defineConfig } from 'vitest/config';

// 运行器按 realtime-gateway.json 的 startupTimeoutMs 传入；直接运行 vitest 时用默认值
const startupTimeoutMs = Number(process.env['CONTRACT_STARTUP_TIMEOUT_MS'] ?? 15_000);

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // 一条用例里可能要启动两三个网关、等几次网络往返；本机一条用例通常不到 1 秒，线上慢几倍，留足余量
    testTimeout: startupTimeoutMs * 2 + 30_000,
    // beforeAll 里启动 Redis：lesson-kit 推荐的限时是 180 秒
    hookTimeout: 180_000,
  },
});
