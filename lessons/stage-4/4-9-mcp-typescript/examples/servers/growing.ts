// 连接期间会多出一个工具的服务。
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

serveStdio(() => {
  const server = new McpServer({ name: 'reports', version: '1.0.0' });
  const done = { content: [{ type: 'text' as const, text: '好了' }] };
  server.registerTool('enable_export', { description: '打开导出功能' }, () => {
    server.registerTool('export', { description: '导出报销单' }, () => done);
    return done;
  });
  return server;
});
