// 文本怎么排序取决于排序规则（collation）。按语言习惯排序的库里，编号的顺序和 JavaScript 不一样。
// 在课程目录 lessons/stage-2/2-9-sql-postgresql 下运行：node examples/collation.ts
import { Client } from 'pg';
import { describeError, startExampleDb } from './support.ts';

const db = await startExampleDb({ schema: false });
const ids = ['ses_B', 'ses_a', 'ses_-x', 'ses__y', 'ses_0'];

// region collation
console.log(`JavaScript 从大到小：${ids.toSorted().reverse().join(' ')}`);
try {
  // 新建一个默认按英语习惯排序（ICU 的 en-US）的库，模拟使用者自己装的数据库
  await db.pool.query(
    "CREATE DATABASE english TEMPLATE template0 LOCALE_PROVIDER icu ICU_LOCALE 'en-US' LOCALE 'C'",
  );
  const url = new URL(db.url);
  url.pathname = '/english';
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  await client.query('CREATE TABLE plain (id text); CREATE TABLE binary_ (id text COLLATE "C")');
  for (const table of ['plain', 'binary_']) {
    await client.query(`INSERT INTO ${table} SELECT unnest($1::text[])`, [ids]);
    const rows = await client.query<{ id: string }>(`SELECT id FROM ${table} ORDER BY id DESC`);
    const label = table === 'plain' ? 'id text            ' : 'id text collate "C"';
    console.log(`${label} 从大到小：${rows.rows.map((row) => row.id).join(' ')}`);
  }
  await client.end();
} catch (error) {
  console.log(`这个 PostgreSQL 不支持 ICU 排序规则，跳过演示：${describeError(error)}`);
}
// endregion collation

await db.close();
