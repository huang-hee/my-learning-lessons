/**
 * 把老系统接进来的两个命令：
 *   node src/cli.ts sync <快照文件>    从老系统取一批数据，断了再运行一次会接着取
 *   node src/cli.ts serve <快照文件>   启动 MCP 服务，走标准输入输出，给 MCP 客户端用
 *
 * sync 要三个环境变量：LEGACY_ORIGIN、LEGACY_USER、LEGACY_PASSWORD
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createLegacyClient } from './client.ts';
import { createStandardServer, openSnapshot } from './index.ts';
import { listQuarantine, openStore } from './store.ts';
import { syncStandards } from './sync.ts';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`先设置环境变量 ${name}`);
  return value;
}

const [command, path] = process.argv.slice(2);
if (command === 'sync' && path) {
  const client = createLegacyClient({
    origin: env('LEGACY_ORIGIN'),
    user: env('LEGACY_USER'),
    password: env('LEGACY_PASSWORD'),
  });
  const db = openStore(path);
  try {
    const { total, accepted, quarantined } = await syncStandards(client, db);
    console.log(`源数据 ${total} 行：收下 ${accepted} 行，隔离 ${quarantined} 行`);
    for (const { sourceId, page, line, reason } of listQuarantine(db)) {
      console.log(`  第 ${page} 页第 ${line} 行，序号 ${sourceId}：${reason}`);
    }
  } finally {
    db.close();
  }
} else if (command === 'serve' && path) {
  // 标准输出是 MCP 的通道，日志只能写到标准错误
  await createStandardServer(openSnapshot(path)).connect(new StdioServerTransport());
  console.error('MCP 服务已启动');
} else {
  console.error('用法：node src/cli.ts sync <快照文件> | node src/cli.ts serve <快照文件>');
  process.exitCode = 2;
}
