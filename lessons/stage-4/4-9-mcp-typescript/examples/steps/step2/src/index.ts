import type { Client } from '@modelcontextprotocol/client';
import type { ToolRegistry } from './registry.ts';

type ToolClient = Pick<Client, 'listTools' | 'callTool' | 'close'>;
export type ServerSource = { id: string; connect: () => Promise<ToolClient> };

export function withToolRegistry<T>(
  sources: readonly ServerSource[],
  run: (registry: ToolRegistry) => Promise<T>,
): Promise<T> {
  // TODO：打开配置里的服务，登记工具，用完后全部关闭。
  void sources;
  void run;
  return Promise.reject(new Error('先完成 withToolRegistry'));
}
