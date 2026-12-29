import type { CallToolResult, Client, Tool } from '@modelcontextprotocol/client';
import { createHash } from 'node:crypto';

// #region types
export type ModelTool = {
  type: 'function';
  function: { name: string; description: string; parameters: Tool['inputSchema'] };
};

type ToolRoute = { client: Pick<Client, 'callTool'>; tool: Tool };
// #endregion types

// #region alias
/** 模型接口只收字母、数字、下划线和连字符，最长 64 个。 */
export function modelToolName(serverId: string, toolName: string): string {
  const full = `${serverId}__${toolName}`;
  if (/^[\w-]{1,64}$/.test(full)) return full;

  const hash = createHash('sha256').update(full).digest('hex').slice(0, 8);
  return `${full.replace(/[^\w-]/g, '_').slice(0, 55)}_${hash}`;
}
// #endregion alias

export class ToolRegistry {
  #routes = new Map<string, ToolRoute>();

  // #region add
  add(serverId: string, client: Pick<Client, 'callTool'>, tools: readonly Tool[]): void {
    const pending = new Map<string, ToolRoute>();
    for (const tool of tools) {
      const name = modelToolName(serverId, tool.name);
      if (this.#routes.has(name) || pending.has(name)) throw new Error(`工具名重复：${name}`);
      pending.set(name, { client, tool });
    }
    for (const [name, route] of pending) this.#routes.set(name, route);
  }

  definitions(): ModelTool[] {
    return [...this.#routes].map(([name, { tool }]) => ({
      type: 'function',
      function: { name, description: tool.description ?? '', parameters: tool.inputSchema },
    }));
  }
  // #endregion add

  // #region route
  async call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const route = this.#routes.get(name);
    if (route === undefined) throw new Error(`没有这个工具：${name}`);
    return route.client.callTool({ name: route.tool.name, arguments: args }, { timeout: 5000 });
  }
  // #endregion route
}

// #region text
/** 把工具结果变成 tool 消息的正文。 */
export function toolText({ content, structuredContent, isError }: CallToolResult): string {
  const parts = content.map((block) =>
    block.type === 'text' ? block.text : `[${block.type} 内容，没有转给模型]`,
  );
  // 有文字时，结构化结果通常就是同一份数据，不重复给
  if (structuredContent !== undefined && !content.some(({ type }) => type === 'text')) {
    parts.push(JSON.stringify(structuredContent));
  }
  const text = parts.join('\n') || '工具没有返回内容';
  return isError === true ? `工具执行失败：${text}` : text;
}
// #endregion text
