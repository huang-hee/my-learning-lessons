// 示例共用：起一个临时的 PostgreSQL；按需加载正确的实现，或者换上 dev/mutants.ts 里某个错误的实现。
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { startPostgres, type PostgresService } from '@mll/lesson-kit/services';
import { applyPatches, MUTANTS } from '../dev/mutants.ts';
import type * as AppModule from '../solution/src/app.ts';
import type * as DbModule from '../solution/src/db.ts';
import type * as MemoryModule from '../solution/src/memory-store.ts';
import type * as PgModule from '../solution/src/pg-store.ts';

const LESSON_DIR = fileURLToPath(new URL('..', import.meta.url));

export interface Implementation {
  buildApp: typeof AppModule.buildApp;
  createPgStore: typeof PgModule.createPgStore;
  createMemoryStore: typeof MemoryModule.createMemoryStore;
  /** 删掉错误实现的临时副本 */
  dispose(): void;
}

/** 加载参考答案的会话服务；传了 mutantId 就复制一份、改上那一处错误再加载 */
export async function loadImplementation(mutantId?: string): Promise<Implementation> {
  let dir = join(LESSON_DIR, 'solution');
  let dispose = () => {};
  const mutant = MUTANTS.find((item) => item.id === mutantId);
  if (mutant !== undefined) {
    dir = mkdtempSync(join(tmpdir(), 'lesson-2-18-example-'));
    cpSync(join(LESSON_DIR, 'solution'), dir, { recursive: true });
    const file = join(dir, 'src', mutant.file);
    writeFileSync(file, applyPatches(readFileSync(file, 'utf8'), mutant));
    symlinkSync(
      join(LESSON_DIR, 'node_modules'),
      join(dir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    dispose = () => rmSync(dir, { recursive: true, force: true });
  }
  const app = (await import(join(dir, 'src', 'app.ts'))) as typeof AppModule;
  const pg = (await import(join(dir, 'src', 'pg-store.ts'))) as typeof PgModule;
  const memory = (await import(join(dir, 'src', 'memory-store.ts'))) as typeof MemoryModule;
  return {
    buildApp: app.buildApp,
    createPgStore: pg.createPgStore,
    createMemoryStore: memory.createMemoryStore,
    dispose,
  };
}

export interface ExampleDb {
  service: PostgresService;
  pool: Pool;
  close(): Promise<void>;
}

/** 起一个临时的 PostgreSQL，建好参考答案的表 */
export async function startExampleDb(): Promise<ExampleDb> {
  const { applySchema, createPool } = (await import(
    join(LESSON_DIR, 'solution', 'src', 'db.ts')
  )) as typeof DbModule;
  const service = await startPostgres();
  const pool = createPool(service.url);
  await applySchema(pool);
  return {
    service,
    pool,
    async close() {
      await pool.end();
      await service.stop();
    },
  };
}
