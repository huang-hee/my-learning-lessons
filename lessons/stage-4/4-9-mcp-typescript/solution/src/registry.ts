import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

type ToolRoute = { client: Pick<Client, 'callTool'>; tool: Tool };

export class ToolRegistry {
  #routes = new Map<string, ToolRoute>();

  // #region add
  add(serverId: string, client: Pick<Client, 'callTool'>, tools: readonly Tool[]): void {
    const pending = new Map<string, ToolRoute>();

    for (const tool of tools) {
      const name = `${serverId}__${tool.name}`;
      if (this.#routes.has(name) || pending.has(name)) {
        throw new Error(`重复的工具别名：${name}`);
      }
      pending.set(name, { client, tool });
    }

    for (const [name, route] of pending) this.#routes.set(name, route);
  }

  definitions(): Tool[] {
    return [...this.#routes].map(([name, { tool }]) => ({ ...tool, name }));
  }
  // #endregion add

  // #region route
  async call(name: string, args: Record<string, unknown>): ReturnType<Client['callTool']> {
    const route = this.#routes.get(name);
    if (route === undefined) throw new Error(`未知工具：${name}`);

    return await route.client.callTool({ name: route.tool.name, arguments: args }, undefined, {
      timeout: 5000,
    });
  }
  // #endregion route
}
