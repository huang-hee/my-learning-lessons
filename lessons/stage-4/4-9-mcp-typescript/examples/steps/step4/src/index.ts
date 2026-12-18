import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { listAllTools } from './client.ts';
import { ToolRegistry } from './registry.ts';

type ToolClient = Pick<Client, 'listTools' | 'callTool' | 'close'>;
export type ServerSource = { id: string; connect: () => Promise<ToolClient> };

// #region sources
function validateSources(sources: readonly ServerSource[]): void {
  const seen = new Set<string>();
  for (const { id } of sources) {
    if (!/^[a-z][a-z0-9-]*$/.test(id) || seen.has(id)) {
      throw new Error(`无效或重复的服务编号：${id}`);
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
  let value: T;
  let cleanup: PromiseSettledResult<void>[];

  try {
    for (const source of sources) {
      const client = await source.connect();
      opened.push(client);
      registry.add(source.id, client, await listAllTools(client));
    }
    value = await run(registry);
  } finally {
    cleanup = await Promise.allSettled(opened.map(async (client) => client.close()));
  }

  const errors: unknown[] = [];
  for (const item of cleanup) {
    if (item.status === 'rejected') errors.push(item.reason);
  }
  if (errors.length > 0) throw new AggregateError(errors, '关闭 MCP 客户端失败');
  return value;
}
// #endregion scope
