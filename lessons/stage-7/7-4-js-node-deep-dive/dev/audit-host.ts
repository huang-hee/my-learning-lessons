// 子进程：用一直写不进去的审计启动练习里的服务，看它会不会被这个错误带走
import type { LogEntry } from '../solution/src/types.ts';
import { startService } from './harness.ts';

const logs: LogEntry[] = [];
const audits: { requestId: string; question: string }[] = [];
const service = await startService(process.argv[2]!, {
  audit: ({ requestId, question }) => {
    audits.push({ requestId, question });
    return Promise.reject(new Error('审计库连不上'));
  },
  log: (entry) => logs.push({ ...entry }),
});
process.on('message', () => process.send?.({ logs, audits }));
process.send?.({ base: service.base });
