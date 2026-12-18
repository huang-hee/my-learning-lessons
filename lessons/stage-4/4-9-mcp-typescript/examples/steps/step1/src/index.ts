import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { ToolRegistry } from './registry.ts';

type ToolClient = Pick<Client, 'listTools' | 'callTool' | 'close'>;
export type ServerSource = { id: string; connect: () => Promise<ToolClient> };

export function withToolRegistry<T>(
  sources: readonly ServerSource[],
  run: (registry: ToolRegistry) => Promise<T>,
): Promise<T> {
  void sources;
  void run;
  return Promise.reject(new Error('先完成多服务管理'));
}
