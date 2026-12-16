// 启动示例服务：node src/main.ts（端口默认 5476，PORT 环境变量可以改）。这个文件是现成的，练习里不用改。
// 主线程被占住超过 200 毫秒时打一行警告，用的是 2.2 写的监控。
import { buildApp } from './app.ts';
import { createFakeModel } from './fake-model.ts';
import { createLoopMonitor } from './loop-monitor.ts';

const port = Number(process.env['PORT'] ?? 5476);
const app = buildApp({ model: createFakeModel({ chunkMs: 5 }) });
createLoopMonitor({
  thresholdMs: 200,
  onBlocked: ({ durationMs }) =>
    console.warn(`⚠ 事件循环被阻塞了约 ${Math.round(durationMs)} 毫秒`),
});
await app.listen({ port, host: '127.0.0.1' });
console.log(`服务已启动：http://127.0.0.1:${port}，进程编号 ${process.pid}`);

// Ctrl+C 时正常退出：用 --cpu-prof 启动时，分析文件只在进程正常退出时写出
process.once('SIGINT', () => {
  void app.close().then(() => process.exit(0));
});
