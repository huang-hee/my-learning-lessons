import type { CallToolResult, Client, ContentBlock, Tool } from '@modelcontextprotocol/client';
import { createHash } from 'node:crypto';

export type ModelTool = {
  type: 'function';
  function: { name: string; description: string; parameters: Tool['inputSchema'] };
};

type Entry = { alias: string; tool: Tool; client: Pick<Client, 'callTool'> };

export function modelToolName(serverId: string, toolName: string): string {
  const wanted = `${serverId}__${toolName}`;
  const safe = [...wanted].map((char) => (/[A-Za-z0-9_-]/.test(char) ? char : '-')).join('');
  if (safe === wanted && wanted.length <= 64) return wanted;
  const suffix = createHash('sha1').update(wanted).digest('hex').slice(0, 12);
  return `${safe.slice(0, 64 - 1 - suffix.length)}-${suffix}`;
}

export class ToolRegistry {
  private entries: Entry[] = [];

  add(serverId: string, client: Pick<Client, 'callTool'>, tools: readonly Tool[]): void {
    const next = [
      ...this.entries,
      ...tools.map((tool) => ({ alias: modelToolName(serverId, tool.name), tool, client })),
    ];
    const aliases = next.map(({ alias }) => alias);
    const repeated = aliases.filter((alias, index) => aliases.indexOf(alias) !== index);
    if (repeated.length > 0) throw new Error(`这些工具名重复了：${repeated.join('、')}`);
    this.entries = next;
  }

  definitions(): ModelTool[] {
    return this.entries.map(({ alias, tool }) => ({
      type: 'function',
      function: {
        name: alias,
        description: tool.description ?? tool.title ?? '',
        parameters: tool.inputSchema,
      },
    }));
  }

  async call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const entry = this.entries.find(({ alias }) => alias === name);
    if (!entry) throw new Error(`目录里没有 ${name}`);
    const { client, tool } = entry;
    return client.callTool({ name: tool.name, arguments: args });
  }
}

function describeBlock(block: ContentBlock): string {
  switch (block.type) {
    case 'text':
      return block.text;
    case 'resource_link':
      return `资源：${block.uri}`;
    default:
      return `（省略了一段 ${block.type}）`;
  }
}

export function toolText(result: CallToolResult): string {
  const lines = result.content.map(describeBlock);
  if (result.structuredContent) lines.push(JSON.stringify(result.structuredContent, null, 2));
  if (lines.length === 0) lines.push('（没有内容）');
  if (result.isError) lines.unshift('错误');
  return lines.join('\n\n');
}
