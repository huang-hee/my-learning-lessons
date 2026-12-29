// 判题用的服务：node service.ts <类型>。
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';

const kind = process.argv[2];
const make = (tools: boolean) => {
  const server = new McpServer({ name: `mll-${kind}`, version: '1.0.0' });
  if (tools) {
    server.registerTool('ping', { description: '判题用' }, () => ({
      content: [{ type: 'text', text: `pong ${process.pid}` }],
    }));
  } else {
    server.registerResource('说明', 'mll://note', {}, (uri) => ({
      contents: [{ uri: uri.href, text: '只有资源' }],
    }));
  }
  return server;
};

if (kind === 'exit') process.exit(3);
else if (kind === 'legacy') await make(true).connect(new StdioServerTransport());
else serveStdio(() => make(kind === 'modern'));
