// #region imports
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { createLimiter } from './limit.ts';
import { findPolicy } from './report.ts';
// #endregion imports

// #region tool-result
function toolResult(data: Record<string, unknown>, isError = false): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    structuredContent: data,
    isError,
  };
}
// #endregion tool-result

// #region register
export function createPolicyServer(db: DatabaseSync, now?: () => number): McpServer {
  const server = new McpServer({ name: 'legacy-travel-report', version: '1.0.0' });
  const take = createLimiter(now);

  server.registerTool(
    'lookup_travel_policy',
    {
      description: '按确切版本读取差旅住宿报销制度。金额单位为分。',
      inputSchema: z.strictObject({ version: z.number().int().positive() }),
      annotations: { readOnlyHint: true },
    },
    ({ version }) => {
      const retryAfterMs = take();
      if (retryAfterMs > 0) {
        return toolResult({ status: 'rate_limited', retryAfterMs }, true);
      }

      try {
        const policy = findPolicy(db, version);
        return policy
          ? toolResult({ status: 'found', ...policy })
          : toolResult({ status: 'not_found' });
      } catch {
        return toolResult({ status: 'unavailable' }, true);
      }
    },
  );

  return server;
}
// #endregion register
