// pnpm lesson demo 2.7 的示例：分四幕展示分层之后能做到的事。--mine 时运行学习者自己的代码。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findViolations } from '../tests/import-graph.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const src = (file: string) => join(target, 'src', file);

type ServiceModule = typeof import('../solution/src/session-service.ts');
type MemoryModule = typeof import('../solution/src/repositories/memory.ts');
type SqliteModule = typeof import('../solution/src/repositories/sqlite.ts');
type MainModule = typeof import('../solution/src/main.ts');

async function load<T>(file: string): Promise<T | null> {
  if (!existsSync(src(file))) {
    console.log(`   （还没有 src/${file}，跳过这一幕）`);
    return null;
  }
  return (await import(src(file))) as T;
}

const fixedClock = () => new Date('2030-01-01T00:00:00.000Z');
const counterIds = () => {
  let n = 0;
  return (prefix: 'ses' | 'msg') => `${prefix}_demo_${(n += 1)}`;
};

console.log('① 不起 HTTP 服务，直接调用服务层：时钟和编号都是注入的');
const serviceModule = await load<ServiceModule>('session-service.ts');
const memoryModule = await load<MemoryModule>('repositories/memory.ts');
if (serviceModule !== null && memoryModule !== null) {
  const service = serviceModule.createSessionService({
    repository: memoryModule.createMemorySessionRepository(),
    now: fixedClock,
    newId: counterIds(),
  });
  const created = await service.create('user_1', '  演示会话  ');
  console.log(`   create 返回：${JSON.stringify(created)}`);
  try {
    await service.create('user_1', '   ');
  } catch (error) {
    console.log(`   标题只有空白：${(error as Error).message}`);
  }
}

console.log('\n② 同一个服务，换两种仓储，调用代码一行不改');
const sqliteModule = await load<SqliteModule>('repositories/sqlite.ts');
const dir = mkdtempSync(join(tmpdir(), 'lesson-2-7-demo-'));
try {
  if (serviceModule !== null && memoryModule !== null && sqliteModule !== null) {
    const sqlite = sqliteModule.createSqliteSessionRepository(join(dir, 'scene2.db'));
    for (const [name, repository] of [
      ['内存', memoryModule.createMemorySessionRepository()],
      ['SQLite', sqlite],
    ] as const) {
      const service = serviceModule.createSessionService({
        repository,
        now: fixedClock,
        newId: counterIds(),
      });
      for (const title of ['周报', '读书笔记', '旅行计划']) await service.create('user_1', title);
      const page = await service.list('user_1', { limit: 2 });
      console.log(
        `   ${name}仓储，第一页：${page.sessions.map((s) => s.title).join('、')}，还有下一页：${page.nextCursor !== null}`,
      );
    }
    sqlite.close();
  }

  console.log('\n③ 用 SQLite 启动服务，关掉再启动，数据还在');
  const mainModule = await load<MainModule>('main.ts');
  if (mainModule !== null) {
    const config = {
      store: 'sqlite' as const,
      dbPath: join(dir, 'scene3', 'sessions.db'),
      apiKeys: new Map([['demo-key', 'user_1']]),
    };
    const headers = { authorization: 'Bearer demo-key' };
    try {
      const first = mainModule.createServer(config);
      await first.inject({
        method: 'POST',
        url: '/api/sessions',
        headers,
        payload: { title: '重启前写的' },
      });
      await first.close();
      console.log('   第一次启动：创建了「重启前写的」，然后关掉服务');
      const second = mainModule.createServer(config);
      const listed = await second.inject({ method: 'GET', url: '/api/sessions', headers });
      console.log(`   第二次启动后的列表：${listed.body}`);
      await second.close();
    } catch (error) {
      console.log(`   启动失败：${(error as Error).message}`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('\n④ 服务层的导入关系：session-service.ts 碰不到 HTTP 和存储');
if (existsSync(src('session-service.ts'))) {
  const violations = findViolations(src('session-service.ts'), join(target, 'src'), [
    { packages: /^fastify$|^https?$/, local: /^http\/|^app\.ts$/, label: ' HTTP' },
    { packages: /^sqlite$|^pg$|^fs$/, local: /^repositories\//, label: '具体存储' },
  ]);
  console.log(
    violations.length === 0
      ? '   没有发现：它只导入了领域类型、仓储接口和游标函数'
      : violations.map((v) => `   ${v.chain.join(' → ')}：${v.reason}`).join('\n'),
  );
} else {
  console.log('   （还没有 src/session-service.ts，跳过这一幕）');
}
