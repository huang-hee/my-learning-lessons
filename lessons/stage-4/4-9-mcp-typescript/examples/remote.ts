// 连一个要令牌的远程服务，地址和令牌从环境变量读。
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { connectToolClient } from '../solution/src/client.ts';
import { withToolRegistry } from '../solution/src/index.ts';
import { toolText } from '../solution/src/registry.ts';

const { MCP_URL, MCP_TOKEN } = process.env;
if (!MCP_URL) throw new Error('先设置 MCP_URL 和 MCP_TOKEN');

// #region remote
const reports = (token?: string) => ({
  id: 'reports',
  connect: () =>
    connectToolClient(
      new StreamableHTTPClientTransport(new URL(MCP_URL), {
        authProvider: { token: () => Promise.resolve(token) },
      }),
    ),
});
// #endregion remote

for (const [title, token] of [
  ['不带令牌', undefined],
  ['带上令牌', MCP_TOKEN],
] as const) {
  console.log(title);
  try {
    await withToolRegistry([reports(token)], async (registry) => {
      const names = registry.definitions().map(({ function: { name } }) => name);
      console.log(`  工具：${names.join('、')}`);
      const result = await registry.call('reports__get_report', { report_id: 'BX-07' });
      console.log(`  结果：${toolText(result)}`);
    });
  } catch (error) {
    console.log(`  没有连上：${error instanceof Error ? error.name : '未知错误'}`);
  }
}
