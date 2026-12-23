import { defineConfig } from 'vitest/config';

// 运行器按 agent-core.json 的 startupTimeoutMs 传入；直接运行 vitest 时用默认值
const startupTimeoutMs = Number(process.env.CONTRACT_STARTUP_TIMEOUT_MS ?? 15_000);

// 扩展集合不算进各语言实战课的条数，由 cli.ts 的 --extended 打开
const extended = process.env.CONTRACT_SUITE === 'extended';

export default defineConfig({
  test: {
    include: [extended ? 'tests-extended/**/*.test.ts' : 'tests/**/*.test.ts'],
    globalSetup: ['src/global-setup.ts'],
    // 用例里有真实的网络往返和定时（心跳、超时）。规格允许每个任务创建后 5 秒才开始执行、
    // 终态后 5 秒才关闭连接，一条用例里会依次跑几个任务（最多的是先让 3 个任务等待确认、
    // 再跑完 1 个），这些时间都要算进来，再留足余量，避免合规的实现或繁忙的机器被误判
    testTimeout: 60_000,
    // beforeAll 里要启动被测服务：等待就绪的上限加上失败时停止服务的时间
    hookTimeout: startupTimeoutMs + 20_000,
  },
});
