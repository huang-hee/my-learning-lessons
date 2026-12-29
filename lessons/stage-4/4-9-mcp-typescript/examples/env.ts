// 子进程收到哪些环境变量：不传 env，和用 env 明确给一个。
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import { connectToolClient } from '../solution/src/client.ts';
import { toolText } from '../solution/src/registry.ts';

process.env.DEMO_TOKEN = '演示用的值';
const command = process.execPath;
const args = [fileURLToPath(new URL('./servers/env.ts', import.meta.url))];

// #region pass
const inherited = new StdioClientTransport({ command, args });
const explicit = new StdioClientTransport({
  command,
  args,
  env: { DEMO_TOKEN: process.env.DEMO_TOKEN },
});
// #endregion pass

for (const [title, transport] of [
  ['不传 env', inherited],
  ['明确传 env', explicit],
] as const) {
  const client = await connectToolClient(transport);
  console.log(`${title}：${toolText(await client.callTool({ name: 'has_env' }))}`);
  await client.close();
}
