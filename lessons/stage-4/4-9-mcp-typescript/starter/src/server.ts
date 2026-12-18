import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export const directories = {
  travel: new Map([
    ['A17', '国内差旅报销'],
    ['C08', '市内交通报销'],
  ]),
  benefits: new Map([
    ['A17', '年度体检补贴'],
    ['B04', '学习津贴'],
  ]),
};

export type Directory = keyof typeof directories;

export function createDirectoryServer(directory: Directory): McpServer {
  // TODO：为两个服务注册同名的 lookup 工具。
  return new McpServer({ name: directory, version: '1.0.0' });
}
