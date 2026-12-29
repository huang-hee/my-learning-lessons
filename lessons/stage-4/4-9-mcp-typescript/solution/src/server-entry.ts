// 服务的启动入口：node server-entry.ts travel。课程写好的，不用改。
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createDirectoryServer } from './server.ts';

const directory = process.argv[2];
if (directory !== 'travel' && directory !== 'benefits') {
  console.error('请选择 travel 或 benefits');
  process.exitCode = 1;
} else {
  serveStdio(() => createDirectoryServer(directory));
}
