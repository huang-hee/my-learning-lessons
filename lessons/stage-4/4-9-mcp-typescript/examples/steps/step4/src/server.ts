import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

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

// #region register
export function createDirectoryServer(directory: Directory): McpServer {
  const server = new McpServer({ name: directory, version: '1.0.0' });

  server.registerTool(
    'lookup',
    {
      description: directory === 'travel' ? '按编号查询差旅制度' : '按编号查询福利制度',
      inputSchema: z.object({ code: z.string().regex(/^[A-Z][0-9]{2}$/) }),
      annotations: { readOnlyHint: true },
    },
    ({ code }) => {
      const title = directories[directory].get(code);
      return title === undefined
        ? { content: [{ type: 'text', text: '未找到制度编号' }], isError: true }
        : { content: [{ type: 'text', text: title }] };
    },
  );

  return server;
}
// #endregion register
