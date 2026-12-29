import type { CallToolResult, Client, Tool } from '@modelcontextprotocol/client';

// #region types
export type ModelTool = {
  type: 'function';
  function: { name: string; description: string; parameters: Tool['inputSchema'] };
};

type ToolRoute = { client: Pick<Client, 'callTool'>; tool: Tool };
// #endregion types

/** 模型接口只收字母、数字、下划线和连字符，最长 64 个。 */
export function modelToolName(serverId: string, toolName: string): string {
  // TODO：把服务编号和工具名合成一个模型能用的名字。
  void serverId;
  return toolName;
}

export class ToolRegistry {
  #routes = new Map<string, ToolRoute>();

  add(serverId: string, client: Pick<Client, 'callTool'>, tools: readonly Tool[]): void {
    // TODO：登记工具和它所属的连接。
    void serverId;
    void client;
    void tools;
  }

  definitions(): ModelTool[] {
    // TODO：交出模型请求里的 tools。
    return [];
  }

  call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    // TODO：按模型用的名字找到连接和原来的工具名，再发请求。
    void args;
    return Promise.reject(new Error(`先完成 call（登记了 ${this.#routes.size} 个）：${name}`));
  }
}

/** 把工具结果变成 tool 消息的正文。 */
export function toolText(result: CallToolResult): string {
  // TODO：多段文字、结构化结果和失败标记都要留下。
  void result;
  return '';
}
