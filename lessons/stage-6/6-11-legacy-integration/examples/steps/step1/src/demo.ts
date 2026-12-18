import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { DatabaseSync } from 'node:sqlite';
import { withPolicyClient } from './client.ts';
import { withReportFixture } from './fixture.ts';
import { createPolicyServer } from './index.ts';
import { openReport } from './report.ts';

function probeWrite(db: DatabaseSync): string {
  db.exec('BEGIN');
  try {
    db.exec('UPDATE policy_archive SET nightly_fen = 1 WHERE doc_ver = 2');
    return '写入被接受（已回滚）';
  } catch (error) {
    if (error instanceof Error && 'errcode' in error && error.errcode === 8) {
      return 'SQLITE_READONLY';
    }
    throw error;
  } finally {
    db.exec('ROLLBACK');
  }
}

// #region call-tool
async function lookup(client: Client, version: unknown) {
  return client.callTool(
    { name: 'lookup_travel_policy', arguments: { version } },
    CallToolResultSchema,
  );
}
// #endregion call-tool

await withReportFixture(async (path) => {
  let db: DatabaseSync;
  try {
    db = openReport(path);
  } catch {
    console.log('报告库未接通，请先完成只读连接。');
    return;
  }

  try {
    console.log('第一幕：用读取端连接探测写入');
    console.log(probeWrite(db));

    let now = 0;
    const server = createPolicyServer(db, () => now);
    await withPolicyClient(server, async (client) => {
      console.log('第二幕：列出工具，读取两版差旅制度');
      const { tools } = await client.listTools();
      console.log('工具：', tools.map(({ name }) => name).join('、') || '尚未注册');
      if (!tools.some(({ name }) => name === 'lookup_travel_policy')) return;

      console.log('第 1 版：', JSON.stringify((await lookup(client, 1)).structuredContent));
      console.log('第 2 版：', JSON.stringify((await lookup(client, 2)).structuredContent));

      console.log('第三幕：查询过快、未收录、格式有误、来源故障');
      console.log('窗口内第三次：', JSON.stringify((await lookup(client, 2)).structuredContent));
      now = 1000;
      console.log('已过一秒：', JSON.stringify((await lookup(client, 3)).structuredContent));
      console.log('字符串版本 isError：', (await lookup(client, '2')).isError === true);
      db.close();
      console.log('连接已关闭：', JSON.stringify((await lookup(client, 2)).structuredContent));
    });
  } finally {
    if (db.isOpen) db.close();
  }
});
