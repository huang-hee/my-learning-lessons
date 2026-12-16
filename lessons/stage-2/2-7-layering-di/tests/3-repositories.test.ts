import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { check, exported, load } from './support.ts';
import {
  describeSessionRepository,
  type ContractRepository,
} from './session-repository.contract.ts';

type Repository = ContractRepository & { close?: () => void };

// region describe
describeSessionRepository('内存仓储通过同一套仓储测试', async () => {
  const module = await load<Record<string, unknown>>('repositories/memory.ts', '第 1 步要建它');
  return exported<() => Repository>(
    module,
    'createMemorySessionRepository',
    'repositories/memory.ts',
  )();
});
// endregion describe

const dir = mkdtempSync(join(tmpdir(), 'lesson-2-7-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let count = 0;

describeSessionRepository(
  'SQLite 仓储通过同一套仓储测试',
  async () => {
    const module = await load<Record<string, unknown>>('repositories/sqlite.ts', '第 3 步要建它');
    const create = exported<(path: string) => Repository>(
      module,
      'createSqliteSessionRepository',
      'repositories/sqlite.ts',
    );
    count += 1;
    const repository = create(join(dir, `check-${count}`, 'sessions.db'));
    check(
      typeof repository.close === 'function',
      'createSqliteSessionRepository 返回的对象要有 close()，组装根靠它关掉数据库',
      '有 close 方法',
      '没有',
    );
    return repository;
  },
  { dispose: (repository) => repository.close?.() },
);
