import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DatabaseSync } from 'node:sqlite';

export function createPolicyServer(_db: DatabaseSync, _now?: () => number): McpServer {
  void _db;
  void _now;
  return new McpServer({ name: 'legacy-travel-report', version: '1.0.0' });
}
