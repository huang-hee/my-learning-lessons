// 对一个连接地址执行一条 SQL，把结果打印成表格。配合 pnpm lesson demo 2.9 使用：
// node lessons/stage-2/2-9-sql-postgresql/examples/sql.ts '<连接地址>' 'SELECT * FROM sessions'
import { Client } from 'pg';

const [url, sql] = process.argv.slice(2);
if (url === undefined || sql === undefined) {
  console.error("用法：node examples/sql.ts '<连接地址>' '<一条 SQL>'");
  process.exit(2);
}
const client = new Client({ connectionString: url });
await client.connect();
try {
  const result = await client.query(sql);
  if (result.fields.length > 0) console.table(result.rows);
  else console.log(`${result.command}，影响 ${result.rowCount ?? 0} 行`);
} catch (error) {
  const code = (error as { code?: unknown }).code;
  console.error(
    `出错了${typeof code === 'string' ? `（错误码 ${code}）` : ''}：${(error as Error).message}`,
  );
  process.exitCode = 1;
} finally {
  await client.end();
}
