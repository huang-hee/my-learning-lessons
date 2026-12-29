// 服务中途多出一个工具：整份目录换新的，正在进行的一轮继续用旧的。
import { Client, type Tool } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import { ToolRegistry } from '../solution/src/registry.ts';

const entry = fileURLToPath(new URL('./servers/growing.ts', import.meta.url));
const names = (registry: ToolRegistry) =>
  registry
    .definitions()
    .map(({ function: { name } }) => name)
    .join('、');

// #region refresh
let current = new ToolRegistry();
let refreshed = () => {};
const changed = new Promise<void>((resolve) => (refreshed = resolve));

function replaceTools(tools: readonly Tool[]) {
  const next = new ToolRegistry();
  next.add('reports', client, tools);
  current = next;
}

const client = new Client(
  { name: 'policy-host', version: '1.0.0' },
  {
    versionNegotiation: { mode: 'auto' },
    listChanged: {
      tools: {
        onChanged: (error, tools) => {
          if (error === null && tools !== null) replaceTools(tools);
          refreshed();
        },
      },
    },
  },
);
// #endregion refresh

await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry] }));
try {
  replaceTools((await client.listTools()).tools);
  const thisTurn = current;
  console.log(`这一轮开始时：${names(thisTurn)}`);
  await thisTurn.call('reports__enable_export', {});
  await changed;
  console.log(`这一轮还在用：${names(thisTurn)}`);
  console.log(`下一轮会用到：${names(current)}`);
} finally {
  await client.close();
}
