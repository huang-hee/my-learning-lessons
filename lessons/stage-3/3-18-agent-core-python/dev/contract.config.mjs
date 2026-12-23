import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

// 契约测试的运行器在自己的目录里启动 Vitest。沿用它的配置，只多一个记录进程号的准备文件。
// 用变量拼出地址，让 Node 从契约测试自己的位置解析 vitest/config
const base = pathToFileURL(join(process.cwd(), 'vitest.config.ts')).href;
const { default: config } = await import(base);

export default {
  ...config,
  test: {
    ...config.test,
    // 每个测试文件一个进程，服务的父进程号就能对上测试文件
    pool: 'forks',
    setupFiles: [fileURLToPath(new URL('track.mjs', import.meta.url))],
  },
};
