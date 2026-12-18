import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDirectoryServer } from './server.ts';

const directory = process.argv[2];
if (directory !== 'travel' && directory !== 'benefits') {
  console.error('请选择 travel 或 benefits');
  process.exitCode = 1;
} else {
  const server = createDirectoryServer(directory);
  await server.connect(new StdioServerTransport());
}
