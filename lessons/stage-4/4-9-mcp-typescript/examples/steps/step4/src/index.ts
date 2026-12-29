import type { Client } from '@modelcontextprotocol/client';
import { ToolRegistry } from './registry.ts';

type ToolClient = Pick<Client, 'listTools' | 'callTool' | 'close'>;
export type ServerSource = { id: string; connect: () => Promise<ToolClient> };

// #region sources
function validateSources(sources: readonly ServerSource[]): void {
  const seen = new Set<string>();
  for (const { id } of sources) {
    if (!/^[a-z][a-z0-9-]{0,19}$/.test(id) || seen.has(id)) {
      throw new Error(`服务编号不合规或重复：${id}`);
    }
    seen.add(id);
  }
}
// #endregion sources

// #region scope
export async function withToolRegistry<T>(
  sources: readonly ServerSource[],
  run: (registry: ToolRegistry) => Promise<T>,
): Promise<T> {
  validateSources(sources);
  const opened: ToolClient[] = [];
  const registry = new ToolRegistry();

  try {
    for (const { id, connect } of sources) {
      const client = await connect();
      opened.push(client);
      const { tools } = await client.listTools(undefined, { timeout: 5000 });
      registry.add(id, client, tools);
    }
    return await run(registry);
  } finally {
    const closed = await Promise.allSettled(opened.map(async (client) => client.close()));
    for (const item of closed) {
      if (item.status === 'rejected') console.error('关闭 MCP 连接时出错：', item.reason);
    }
  }
}
// #endregion scope
