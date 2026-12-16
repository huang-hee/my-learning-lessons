// 判题用：创建监控后什么都不做，也不调用 stop()。监控的定时器不该让进程一直不退出。
import { join } from 'node:path';
import type * as MonitorModule from '../../solution/src/loop-monitor.ts';

const target = process.env['LESSON_TARGET'];
if (target === undefined) throw new Error('缺少 LESSON_TARGET');
const { createLoopMonitor } = (await import(
  join(target, 'src', 'loop-monitor.ts')
)) as typeof MonitorModule;

createLoopMonitor({ thresholdMs: 100 });
console.log('created');
