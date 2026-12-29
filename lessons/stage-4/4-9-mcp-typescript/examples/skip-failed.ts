// 有一个服务连不上时，跳过它，用剩下的继续。
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { connectToolClient, directoryTransport } from '../solution/src/client.ts';
import { withToolRegistry, type ServerSource } from '../solution/src/index.ts';

const broken = () => new StdioClientTransport({ command: process.execPath, args: ['-e', ''] });
const sources: ServerSource[] = [
  { id: 'travel', connect: () => connectToolClient(directoryTransport('travel')) },
  { id: 'weather', connect: () => connectToolClient(broken()) },
];

// #region skip
const skipped: string[] = [];
const optional = sources.map(({ id, connect }) => ({
  id,
  connect: () =>
    connect().catch((error: unknown) => {
      skipped.push(`${id}（${error instanceof Error ? error.message : String(error)}）`);
      return { listTools: noTools, callTool: noCall, close: () => Promise.resolve() };
    }),
}));
// #endregion skip

function noTools() {
  return Promise.resolve({ tools: [] });
}

function noCall() {
  return Promise.reject(new Error('这个服务没有连上'));
}

await withToolRegistry(optional, (registry) => {
  const names = registry.definitions().map(({ function: { name } }) => name);
  console.log(`能用的工具：${names.join('、')}`);
  console.log(`没连上：${skipped.join('、')}`);
  return Promise.resolve();
});
