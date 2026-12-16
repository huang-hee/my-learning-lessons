// 连接池和建表。createPool 出自 2.9 的 db.ts。
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';

/** 按连接地址建一个连接池。地址原样使用，不自己拼主机、端口和库名 */
export function createPool(url: string, options: { max?: number } = {}): Pool {
  const pool = new Pool({ connectionString: url, max: options.max ?? 10 });
  // 池里空闲的连接被服务端断开时，连接池会发 error 事件；没人监听的话整个进程会退出
  pool.on('error', (error) => console.error('连接池里的空闲连接出错：', error.message));
  return pool;
}

/** 在一个空库里建表：执行和 src 同级的 schema.sql */
export async function applySchema(pool: Pool): Promise<void> {
  await pool.query(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
}
