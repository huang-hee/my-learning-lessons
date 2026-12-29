import type { Client } from '@modelcontextprotocol/client';
import { ToolRegistry } from './registry.ts';

type ToolClient = Pick<Client, 'listTools' | 'callTool' | 'close'>;
export type ServerSource = { id: string; connect: () => Promise<ToolClient> };

async function load({ connect }: ServerSource, opened: ToolClient[]) {
  const client = await connect();
  opened.push(client);
  const { tools } = await client.listTools();
  return { client, tools };
}

export async function withToolRegistry<T>(
  sources: readonly ServerSource[],
  run: (registry: ToolRegistry) => Promise<T>,
): Promise<T> {
  const ids = sources.map(({ id }) => id);
  const bad = ids.find((id, index) => !/^[a-z][a-z0-9-]*$/.test(id) || ids.indexOf(id) !== index);
  if (bad !== undefined) throw new Error(`服务编号有问题：${bad}`);

  const opened: ToolClient[] = [];
  try {
    // 等全部有了结果再往下走，慢的那个连上后才不会漏掉关闭
    const loaded = await Promise.allSettled(sources.map((source) => load(source, opened)));
    const registry = new ToolRegistry();
    for (const [index, item] of loaded.entries()) {
      if (item.status === 'rejected') throw item.reason;
      registry.add(ids[index] ?? '', item.value.client, item.value.tools);
    }
    return await run(registry);
  } finally {
    await Promise.all(opened.map((client) => client.close().catch(() => undefined)));
  }
}
