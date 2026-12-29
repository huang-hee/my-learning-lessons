// 把自己收到的环境变量名交出去，看看宿主到底传了什么。
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

serveStdio(() => {
  const server = new McpServer({ name: 'env', version: '1.0.0' });
  server.registerTool('has_env', { description: '列出 DEMO_ 开头的环境变量' }, () => {
    const names = Object.keys(process.env).filter((name) => name.startsWith('DEMO_'));
    return { content: [{ type: 'text', text: names.join('、') || '一个也没有' }] };
  });
  return server;
});
