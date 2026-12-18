import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export class ToolRegistry {
  add(serverId: string, client: Pick<Client, 'callTool'>, tools: readonly Tool[]): void {
    // TODO：登记工具与所属连接。
    void serverId;
    void client;
    void tools;
  }

  definitions(): Tool[] {
    return [];
  }

  call(name: string, args: Record<string, unknown>): ReturnType<Client['callTool']> {
    void name;
    void args;
    return Promise.reject(new Error('先完成工具路由'));
  }
}
