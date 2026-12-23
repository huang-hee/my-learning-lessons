import { record } from './judge-log.mjs';

// 在每个测试文件的进程里先运行：记下进程号，服务的日志靠它找到是哪个测试文件启动的
record({ worker: process.pid, file: globalThis.__vitest_worker__.filepath });
