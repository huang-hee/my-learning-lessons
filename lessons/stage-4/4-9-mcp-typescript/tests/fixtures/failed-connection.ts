import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ErrorCode, InitializeRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';

const server = new Server(
  { name: 'mll-connection-fixture', version: '1.0.0' },
  { capabilities: { resources: {} } },
);

if (process.argv[2] === 'bad-init') {
  server.setRequestHandler(InitializeRequestSchema, () => {
    throw new McpError(ErrorCode.InternalError, '判题注入初始化失败');
  });
}

await server.connect(new StdioServerTransport());
