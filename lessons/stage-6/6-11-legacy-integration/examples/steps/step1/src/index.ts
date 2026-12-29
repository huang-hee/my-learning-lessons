import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DatabaseSync } from 'node:sqlite';

/** 查询工具用的连接 */
export function openSnapshot(path: string): DatabaseSync {
  return new DatabaseSync(path);
}

export function createStandardServer(db: DatabaseSync): McpServer {
  void db;
  return new McpServer({ name: 'legacy-lodging-standard', version: '1.0.0' });
}
