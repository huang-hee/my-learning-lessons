// #region imports
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { lastSyncedAt } from './store.ts';
// #endregion imports

// #region open-snapshot
/** 查询工具用：只能读，文件不存在时直接报错 */
export function openSnapshot(path: string): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true, timeout: 2000 });
}
// #endregion open-snapshot

// #region tool-result
function toolResult(data: Record<string, unknown>, isError = false): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    structuredContent: data,
    isError,
  };
}
// #endregion tool-result

// #region one-batch
/** 一次查询要执行几条语句。放进一个读事务，中途发布了新的一批，也只看开始时的那一批 */
function inOneBatch<T>(db: DatabaseSync, read: () => T): T {
  db.exec('BEGIN');
  try {
    return read();
  } finally {
    db.exec('COMMIT');
  }
}
// #endregion one-batch

// #region lookup
interface Query {
  city: string;
  grade: string;
  date: string;
}

function lookup(db: DatabaseSync, { city, grade, date }: Query): Record<string, unknown> {
  const syncedAt = lastSyncedAt(db);
  if (syncedAt === undefined) throw new Error('还没有完整的快照');
  const source = { syncedAt: new Date(syncedAt).toISOString() };

  // 坏行里可能正好是要查的那一条，这时不能说「没有」，也不能拿旧标准充数
  const unclear = db
    .prepare(
      `SELECT source_id AS sourceId, reason FROM current_quarantine
       WHERE city = ? AND grade = ? ORDER BY source_id`,
    )
    .all(city, grade);
  if (unclear.length > 0) {
    return { status: 'needs_review', rows: unclear.map((row) => ({ ...row })), ...source };
  }

  const found = db
    .prepare(
      `SELECT source_id AS sourceId, city, grade, nightly_limit_minor AS nightlyLimitMinor,
              effective_from AS effectiveFrom, effective_to AS effectiveTo
       FROM current_standard
       WHERE city = ?1 AND grade = ?2 AND effective_from <= ?3
         AND (effective_to IS NULL OR effective_to >= ?3)
       ORDER BY effective_from DESC LIMIT 1`,
    )
    .get(city, grade, date);
  return found
    ? { status: 'found', ...found, currency: 'CNY', ...source }
    : { status: 'not_found', ...source };
}
// #endregion lookup

// #region register
export function createStandardServer(db: DatabaseSync): McpServer {
  const server = new McpServer({ name: 'legacy-lodging-standard', version: '1.0.0' });
  server.registerTool(
    'lookup_lodging_standard',
    {
      description:
        '查某城市、某职级在某一天的住宿报销上限。金额单位是分。needs_review 表示老系统里这条数据有问题，要请人确认，不要猜。',
      inputSchema: z.strictObject({
        city: z.string().min(1).max(20).describe('城市名称，如 上海'),
        grade: z.string().min(1).max(20).describe('职级，如 员工、经理、总监'),
        date: z.iso.date().describe('入住日期，YYYY-MM-DD'),
      }),
      annotations: { readOnlyHint: true },
    },
    (query) => {
      try {
        return toolResult(inOneBatch(db, () => lookup(db, query)));
      } catch {
        // 表名、文件路径这些细节不给调用方
        return toolResult({ status: 'unavailable' }, true);
      }
    },
  );
  return server;
}
// #endregion register
