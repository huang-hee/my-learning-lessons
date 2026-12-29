// 只支持旧版协议的服务：不经过 serveStdio，直接接上 stdio 传输。
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createDirectoryServer } from '../../solution/src/server.ts';

await createDirectoryServer('benefits').connect(new StdioServerTransport());
