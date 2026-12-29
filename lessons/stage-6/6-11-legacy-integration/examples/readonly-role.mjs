/**
 * 在临时的 PostgreSQL 里建只读账号，再用它登录试几条语句。
 * node examples/readonly-role.mjs。PostgreSQL 的来源和 2.9 一样：TEST_DATABASE_URL、本机安装的、
 * 都没有时用 Docker 启动一个容器。用完就删。
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// 驱动和临时实例的工具，借用 2.9 装好的
const require = createRequire(
  new URL('../../../stage-2/2-9-sql-postgresql/package.json', import.meta.url),
);

function quit(message) {
  console.error(message);
  process.exit(1);
}

async function loadTools() {
  try {
    const services = pathToFileURL(require.resolve('@mll/lesson-kit/services')).href;
    return { ...require('pg'), ...(await import(services)) };
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND' && error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    return quit('缺少 2.9 的依赖。这个示例借用它们，先在仓库根目录运行 pnpm install，再重新运行。');
  }
}

const { Client, detectService, startPostgres } = await loadTools();

// 先看会用哪一种 PostgreSQL，要启动容器时说一声
const { ok, source, message } = await detectService('postgres');
if (!ok) quit(message);
if (source === 'docker') {
  console.error(
    '本机没有能用的 PostgreSQL，改用 Docker 启动一个临时容器，第一次要下载镜像，用完就删。',
  );
}
const pg = await startPostgres({ sources: [source] });
const password = randomBytes(12).toString('hex');
const database = new URL(pg.url).pathname.slice(1);

async function connect(url) {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

async function attempt(client, label, sql) {
  try {
    const { rows, rowCount, command } = await client.query(sql);
    const detail = command === 'SELECT' ? JSON.stringify(rows[0]) : `影响 ${rowCount ?? 0} 行`;
    console.log(`${label}\n   成功：${detail}`);
  } catch (error) {
    console.log(`${label}\n   ${error.code} ${error.message}`);
  }
}

const UPDATE = "UPDATE report.lodging_standard SET je = '1.00'";
const admin = await connect(pg.url);
let reader;
let weak;
// 已经建好的账号，收尾时删掉
const roles = [];
try {
  // 旧库：住宿标准旁边还有一张不该给的工资表
  await admin.query(`
    CREATE TABLE zsbz (xh int PRIMARY KEY, csmc text, zj text, je text, sxrq text, sfrq text, whr text, bz text);
    INSERT INTO zsbz VALUES (1008, '上海', '员工', '650.00', '2025-07-01', '-', '10586', '');
    CREATE TABLE gongzi (gh text, je numeric);
    INSERT INTO gongzi VALUES ('00042731', 30000)`);
  const sql = readFileSync(new URL('readonly-role.sql', import.meta.url), 'utf8')
    .replaceAll(":'password'", `'${password}'`)
    .replaceAll(':"database"', `"${database}"`);
  await admin.query(sql);
  roles.push('mcp_ro');
  // 对照：改的权限没收回，只靠「默认只读」这个设置
  await admin.query(`
    CREATE ROLE mcp_weak LOGIN PASSWORD '${password}';
    ALTER ROLE mcp_weak SET default_transaction_read_only = on;
    GRANT USAGE ON SCHEMA report TO mcp_weak;
    GRANT SELECT, UPDATE ON report.lodging_standard TO mcp_weak`);
  roles.push('mcp_weak');

  const url = new URL(pg.url);
  url.username = 'mcp_ro';
  url.password = password;
  reader = await connect(url.href);
  await attempt(reader, '① 查视图', 'SELECT * FROM report.lodging_standard');
  await attempt(reader, '② 查原表', 'SELECT * FROM public.zsbz');
  await attempt(reader, '③ 查工资表', 'SELECT * FROM public.gongzi');
  await attempt(reader, '④ 改数据', UPDATE);
  await attempt(reader, '⑤ 一条很慢的查询', 'SELECT pg_sleep(6)');
  const second = await connect(url.href);
  await attempt(second, '⑥ 第 2 条连接', 'SELECT 1 AS ok');
  try {
    await (await connect(url.href)).end();
  } catch (error) {
    console.log(`⑦ 第 3 条连接\n   ${error.code} ${error.message}`);
  }
  await second.end();

  url.username = 'mcp_weak';
  weak = await connect(url.href);
  console.log('换成 mcp_weak');
  await attempt(weak, '⑧ 改数据', UPDATE);
  await attempt(weak, '⑨ 自己关掉「默认只读」', 'SET default_transaction_read_only = off');
  await attempt(weak, '⑩ 再改一次', UPDATE);
} finally {
  await reader?.end();
  await weak?.end();
  try {
    for (const role of roles) await admin.query(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
  } finally {
    await admin.end();
    await pg.stop();
  }
}
