import { afterEach, beforeEach } from 'vitest';
import { PROGRESS_ENV, writeProgress } from './write.ts';

/** 测试进程可能接着跑下一个文件，路径记在进程上；从环境里去掉，用例自己启动的程序不要接着写 */
const memory = process as { mllProgress?: string };
const path = (memory.mllProgress ??= process.env[PROGRESS_ENV]);
delete process.env[PROGRESS_ENV];

beforeEach(({ task }) => {
  writeProgress(path, { type: 'start', name: task.fullTestName, at: Date.now() });
});

afterEach(({ task }) => {
  if (task.result?.state === 'skip') return;
  const [error] = task.result?.errors ?? [];
  writeProgress(path, {
    type: 'case',
    name: task.fullTestName,
    ...(error === undefined
      ? { state: 'passed' }
      : { state: 'failed', message: error.message, body: error.stack ?? error.message }),
  });
});
