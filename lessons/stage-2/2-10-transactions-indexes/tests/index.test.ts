import { readFile } from 'node:fs/promises';
import { Client, type Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { explain, SERVICE_HOOK_TIMEOUT_MS, type PlanNode } from '@mll/lesson-kit/services';
import type * as QuotaModule from '../solution/src/quota.ts';
import { RECENT_MESSAGES, SESSIONS_PAGE } from '../solution/src/slow-queries.ts';
import type * as TransactionModule from '../solution/src/with-transaction.ts';
import {
  check,
  describeError,
  startDatabases,
  targetFile,
  within,
  type Databases,
  type TestDatabase,
} from './support.ts';

const { withTransaction } = (await import(
  targetFile('src/with-transaction.ts')
)) as typeof TransactionModule;
const { consumeQuota } = (await import(targetFile('src/quota.ts'))) as typeof QuotaModule;

let databases: Databases;
beforeAll(async () => {
  databases = await startDatabases();
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

async function withDatabase(run: (db: TestDatabase) => Promise<void>, max?: number): Promise<void> {
  const db = await databases.fresh(max === undefined ? {} : { max });
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

/** 连接池之外的一条独立连接：扮演「另一个请求」 */
async function otherConnection(url: string): Promise<Client> {
  const client = new Client({ connectionString: url });
  client.on('error', () => {});
  await client.connect();
  return client;
}

const codeOf = (error: unknown) => (error as { code?: unknown } | undefined)?.code;

async function remaining(pool: Pool, userId: string): Promise<number | undefined> {
  const result = await pool.query<{ remaining: number }>(
    'select remaining from quotas where user_id = $1',
    [userId],
  );
  return result.rows[0]?.remaining;
}

const insertSession = (db: Pool | PoolClient | Client, id: string) =>
  db.query(
    "insert into sessions (id, owner_id, title, created_at, updated_at) values ($1, 'user_1', $1, now(), now())",
    [id],
  );

async function sessionIds(pool: Pool): Promise<string> {
  const result = await pool.query<{ id: string }>('select id from sessions order by id');
  return result.rows.map((row) => row.id).join('、') || '（没有）';
}

/** 连接池里的连接都还回来了，而且能正常用（不在没结束的事务里） */
async function checkPoolHealthy(pool: Pool, situation: string): Promise<void> {
  const next = await within(pool.query('select 1'), 3000);
  check(
    next.hung !== true,
    `${situation}之后，再从连接池借连接等了 3 秒还没借到：连接没有还回池里。release 要放在 finally 里`,
    '马上借到连接',
    `池里共 ${pool.totalCount} 条连接、空闲 ${pool.idleCount} 条，还在排队`,
  );
  check(
    !('error' in next),
    `${situation}之后，从连接池借到的连接不能用：连接还在没结束的事务里就被还了回去，要先 ROLLBACK 再还`,
    '查询成功',
    describeError(next.error),
  );
}

test('work 正常结束时提交，返回它的结果，连接还回池里', async () => {
  await withDatabase(async ({ pool, url }) => {
    const other = await otherConnection(url);
    try {
      let seenBeforeCommit = '';
      const outcome = await within(
        withTransaction(pool, async (tx) => {
          await insertSession(tx, 'ses_a');
          await insertSession(tx, 'ses_b');
          const seen = await other.query('select id from sessions');
          seenBeforeCommit = seen.rows.length === 0 ? '看不到' : `看到了 ${seen.rows.length} 行`;
          return '结果';
        }),
        5000,
      );
      check(outcome.hung !== true, 'withTransaction 5 秒还没返回', '很快返回', '还没返回');
      check(
        !('error' in outcome),
        'withTransaction 抛出了错误',
        '正常返回',
        describeError(outcome.error),
      );
      check(
        outcome.value === '结果',
        'withTransaction 要返回 work 的返回值',
        '"结果"',
        JSON.stringify(outcome.value),
      );
      check(
        seenBeforeCommit === '看不到',
        'work 还在执行时，别的连接不该看到它写入的行：BEGIN 和 work 里的语句要在同一条连接上',
        '提交前别的连接看不到',
        seenBeforeCommit,
      );
      const ids = await sessionIds(pool);
      check(ids === 'ses_a、ses_b', '提交之后两行都应当在', 'ses_a、ses_b', ids);
      await checkPoolHealthy(pool, '事务提交');
    } finally {
      await other.end();
    }
  }, 1);
});

test('work 抛错时整个事务回滚，错误原样抛给调用方，连接还回池里', async () => {
  await withDatabase(async ({ pool }) => {
    const thrown = new Error('work 里出错了');
    const outcome = await within(
      withTransaction(pool, async (tx) => {
        await insertSession(tx, 'ses_half');
        throw thrown;
      }),
      5000,
    );
    check(outcome.hung !== true, 'withTransaction 5 秒还没返回', '很快抛出错误', '还没返回');
    check(
      'error' in outcome && outcome.error === thrown,
      'withTransaction 要把 work 抛出的错误原样抛出，不包装、不吞掉',
      'work 抛出的那个 Error 对象',
      'error' in outcome ? describeError(outcome.error) : '正常返回了',
    );
    // 连接池只有 1 条连接：先看连接有没有还回来，再看数据
    await checkPoolHealthy(pool, 'work 抛错');
    const ids = await sessionIds(pool);
    check(ids === '（没有）', 'work 抛错之前写入的行留了下来：出错时要 ROLLBACK', '没有行', ids);
  }, 1);
});

test('遇到 40001、40P01 时整个事务重来，最多执行 maxAttempts 次', async () => {
  await withDatabase(async ({ pool, url }) => {
    await pool.query("insert into quotas values ('c', 5), ('a', 100), ('b', 100)");
    const other = await otherConnection(url);
    try {
      // 40001：repeatable read 下读过的行被别人改了，再去改它
      let attempts = 0;
      const levels: string[] = [];
      const serialized = await within(
        withTransaction(
          pool,
          async (tx) => {
            attempts += 1;
            const level = await tx.query<{ transaction_isolation: string }>(
              'show transaction_isolation',
            );
            levels.push(level.rows[0]?.transaction_isolation ?? '');
            await tx.query("select remaining from quotas where user_id = 'c'");
            if (attempts === 1) {
              await other.query("update quotas set remaining = remaining - 1 where user_id = 'c'");
            }
            await tx.query("update quotas set remaining = remaining - 1 where user_id = 'c'");
            return '完成';
          },
          { isolation: 'repeatable read' },
        ),
        8000,
      );
      check(
        levels[0] === 'repeatable read',
        '传了 { isolation: "repeatable read" }，事务的隔离级别却不是它：BEGIN 时要带上隔离级别',
        'repeatable read',
        levels[0] ?? '（work 没有执行）',
      );
      check(
        !('error' in serialized) && serialized.hung !== true && attempts === 2,
        '第一次执行时，读过的行被别的连接改了，更新它会报 40001。这时应当把整个事务重新执行一遍',
        'work 执行 2 次，第二次成功',
        serialized.hung === true
          ? '8 秒还没返回'
          : `work 执行了 ${attempts} 次，${'error' in serialized ? `最后抛出 ${describeError(serialized.error)}` : '返回了'}`,
      );

      // 40P01：两个事务按相反的顺序改两行，互相等对方
      const counts = { first: 0, second: 0 };
      const holds = { first: deferred(), second: deferred() };
      const transfer = (name: 'first' | 'second', from: string, to: string) =>
        withTransaction(pool, async (tx) => {
          counts[name] += 1;
          await tx.query('update quotas set remaining = remaining + 1 where user_id = $1', [from]);
          if (counts[name] === 1) {
            holds[name].resolve();
            await holds[name === 'first' ? 'second' : 'first'].promise;
          }
          await tx.query('update quotas set remaining = remaining + 1 where user_id = $1', [to]);
        });
      const both = await within(
        Promise.allSettled([transfer('first', 'a', 'b'), transfer('second', 'b', 'a')]),
        15_000,
      );
      const failures = (both.value ?? []).filter((item) => item.status === 'rejected');
      check(
        both.hung !== true && failures.length === 0 && counts.first + counts.second === 3,
        '两个事务互相等待，数据库判定死锁、中止其中一个（40P01）。被中止的那个应当重新执行，两个最后都成功',
        '两个事务都成功，一共执行 3 次',
        both.hung === true
          ? '15 秒还没结束'
          : `一共执行 ${counts.first + counts.second} 次，失败 ${failures.length} 个${failures.length > 0 ? `：${describeError((failures[0] as PromiseRejectedResult).reason)}` : ''}`,
      );

      // 上限：每次都是 40001
      const tryLimit = async (options: { maxAttempts?: number }) => {
        let calls = 0;
        const outcome = await within(
          withTransaction(
            pool,
            async (tx) => {
              calls += 1;
              await tx.query(
                "do $$ begin raise exception '模拟的序列化失败' using errcode = 'serialization_failure'; end $$",
              );
            },
            options,
          ),
          8000,
        );
        return { calls, outcome };
      };
      for (const [options, expected] of [
        [{}, 3],
        [{ maxAttempts: 5 }, 5],
      ] as const) {
        const { calls, outcome } = await tryLimit(options);
        const label =
          'maxAttempts' in options ? `maxAttempts 为 ${options.maxAttempts}` : '不传 maxAttempts';
        check(
          outcome.hung !== true && calls === expected && codeOf(outcome.error) === '40001',
          `每次都报 40001 时，${label}，应当一共执行 ${expected} 次，然后把最后一次的错误抛出来`,
          `执行 ${expected} 次，抛出 40001`,
          outcome.hung === true
            ? '8 秒还没结束'
            : `执行 ${calls} 次，${'error' in outcome ? `抛出 ${describeError(outcome.error)}` : '正常返回了'}`,
        );
      }
      await checkPoolHealthy(pool, '重试');
    } finally {
      await other.end();
    }
  }, 4);
});

test('其他错误不重试，原样抛给调用方', async () => {
  await withDatabase(async ({ pool }) => {
    await insertSession(pool, 'ses_dup');
    for (const [label, fail] of [
      ['work 抛出普通的 Error', () => Promise.reject(new Error('业务规则不满足'))],
      ['work 里的插入违反主键（23505）', (tx: PoolClient) => insertSession(tx, 'ses_dup')],
    ] as const) {
      let calls = 0;
      const outcome = await within(
        withTransaction(pool, async (tx) => {
          calls += 1;
          await fail(tx);
        }),
        5000,
      );
      check(
        outcome.hung !== true && calls === 1 && 'error' in outcome,
        `${label}：只有 40001、40P01 才重试，别的错误重来也还是错，应当只执行一次就抛出`,
        'work 执行 1 次，抛出错误',
        outcome.hung === true
          ? '5 秒还没结束'
          : `work 执行了 ${calls} 次，${'error' in outcome ? `抛出 ${describeError(outcome.error)}` : '正常返回了'}`,
      );
    }
  });
});

/**
 * 连接池只有 1 条连接时读出现有的会话。被测代码没把连接还回来（比如先 release、再在同一条连接上 ROLLBACK，
 * 连接和事务的状态就对不上了），查询会一直排队等连接：最多等 3 秒，不让学习者干等到测试超时。
 */
async function idsOnSingleConnection(pool: Pool, situation: string): Promise<string> {
  const read = await within(sessionIds(pool), 3000);
  check(
    read.hung !== true,
    `${situation}之后，连接池里唯一的那条连接等了 3 秒还没还回来。ROLLBACK 要在还连接之前做完，release 放在 finally 里`,
    '马上借到连接',
    `池里共 ${pool.totalCount} 条连接、空闲 ${pool.idleCount} 条，还在排队`,
  );
  check(!('error' in read), `${situation}之后，读表出错了`, '查询成功', describeError(read.error));
  return read.value!;
}

test('嵌套调用用保存点：内层出错只撤销内层的写入，外层还能继续提交', async () => {
  await withDatabase(async ({ pool }) => {
    let caught: unknown;
    const outcome = await within(
      withTransaction(pool, async (tx) => {
        await insertSession(tx, 'ses_outer');
        try {
          await withTransaction(tx, async (inner) => {
            await insertSession(inner, 'ses_inner');
            throw new Error('内层失败');
          });
        } catch (error) {
          caught = error;
        }
        await insertSession(tx, 'ses_after');
        // 内层成功的写入随外层一起提交
        await withTransaction(tx, (inner) => insertSession(inner, 'ses_inner_ok'));
      }),
      5000,
    );
    check(
      outcome.hung !== true && !('error' in outcome),
      '外层接住了内层的错误、继续写入，应当能正常提交。嵌套调用（传入外层的 tx）不要开新事务，用 SAVEPOINT，出错时 ROLLBACK TO SAVEPOINT',
      '外层正常提交',
      outcome.hung === true ? '5 秒还没返回' : describeError(outcome.error),
    );
    check(
      caught instanceof Error && caught.message === '内层失败',
      '内层 work 的错误要原样抛给外层',
      'Error：内层失败',
      caught === undefined ? '外层没有接到错误' : describeError(caught),
    );
    const ids = await idsOnSingleConnection(pool, '嵌套调用正常提交');
    check(
      ids === 'ses_after、ses_inner_ok、ses_outer',
      '内层出错只撤销内层自己的写入；外层的写入和成功的内层写入一起提交',
      'ses_after、ses_inner_ok、ses_outer',
      ids,
    );

    await within(pool.query('delete from sessions'), 3000);
    const failed = await within(
      withTransaction(pool, async (tx) => {
        await withTransaction(tx, (inner) => insertSession(inner, 'ses_inner'));
        throw new Error('外层失败');
      }),
      5000,
    );
    const left = await idsOnSingleConnection(pool, '外层失败');
    const rolledBack = 'error' in failed && left === '（没有）';
    check(
      rolledBack,
      rolledBack || (await rollsBackOnError())
        ? '外层失败时，已经成功的内层写入也要一起回滚：内层不能自己提交'
        : '外层失败时写入的行留了下来，不嵌套时 work 抛错也一样：先满足「work 抛错时整个事务回滚，错误原样抛给调用方，连接还回池里」',
      '没有行',
      left,
    );
  }, 1);
});

/** 不嵌套时 work 抛错，写入的行有没有撤销：在单独的库里试一次，给嵌套那条的说明用 */
async function rollsBackOnError(): Promise<boolean> {
  let left = '';
  await withDatabase(async ({ pool }) => {
    await within(
      withTransaction(pool, async (tx) => {
        await insertSession(tx, 'ses_probe');
        throw new Error('探测');
      }),
      5000,
    );
    // 连接池只有 1 条连接：没回滚就还回来的连接还在那个事务里，看得到自己写的行
    const read = await within(sessionIds(pool), 3000);
    left = read.value ?? '';
  }, 1);
  return left === '（没有）';
}

/** 另一条连接上锁住 quotas 表：读不受影响，写要等它提交 */
async function lockQuotas(gate: Client): Promise<void> {
  await gate.query('begin');
  await gate.query('lock table quotas in share mode');
}

test('并发 50 次扣减、额度为 10：恰好成功 10 次，最后剩 0', async () => {
  await withDatabase(async ({ pool, url }) => {
    await pool.query("insert into quotas values ('user_q', 10)");
    // 50 个请求各占一条连接。另一条连接先锁住表：读照常，写要等。
    // 等还没结束的请求全都卡在锁上（都读到了同一个旧值）再一起放开，然后马上再锁上，
    // 下一波重试同样先读完、卡住、一起放开。冲突的写法每一波都会撞在一起，不靠运气
    const gate = await otherConnection(url);
    const watcher = await otherConnection(url);
    let pending = 50;
    try {
      await lockQuotas(gate);
      const calls = Array.from({ length: 50 }, () =>
        consumeQuota(pool, 'user_q')
          .then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          )
          .finally(() => {
            pending -= 1;
          }),
      );
      const deadline = Date.now() + 15_000;
      let locked = true;
      while (pending > 0 && Date.now() < deadline) {
        for (;;) {
          const waiting = await watcher.query<{ n: string }>(
            "select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
          );
          if (Number(waiting.rows[0]?.n) >= pending || Date.now() > deadline) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await gate.query('commit');
        locked = false;
        if (pending === 0 || Date.now() > deadline) break;
        // 这次的锁要等这一波拿到写锁的请求都结束才拿得到，之后来的重试会卡在它后面
        await lockQuotas(gate);
        locked = true;
      }
      if (locked) await gate.query('commit');
      const settled = await within(Promise.all(calls), 20_000);
      check(settled.hung !== true, '50 次扣减 20 秒还没全部结束', '全部结束', '还有没结束的');
      const results = settled.value ?? [];
      const errors = results.filter((item) => 'error' in item);
      const conflicts = errors.filter((item) => codeOf(item.error) === '40001').length;
      check(
        errors.length === 0,
        conflicts > 0
          ? `有 ${errors.length} 次扣减抛出了错误，其中 ${conflicts} 次是序列化失败（40001）：50 个请求抢同一行时，提高隔离级别加重试每一波只成功一个，重试次数很快用完。这里用解法一，把判断和扣减写进一条 UPDATE`
          : `有 ${errors.length} 次扣减抛出了错误：额度不够时应当返回 false，不要抛错；并发冲突也要自己处理掉`,
        '50 次都正常返回 true 或 false',
        errors
          .slice(0, 3)
          .map((item) => describeError(item.error))
          .join('；'),
      );
      const successes = results.filter((item) => 'value' in item && item.value === true).length;
      const left = await remaining(pool, 'user_q');
      check(
        successes === 10 && left === 0,
        '10 次额度被并发扣减：先查再改的话，几个请求会读到同一个旧值，各自写回「旧值 - 1」，互相覆盖（丢失更新）',
        '成功 10 次，最后剩 0',
        `成功 ${successes} 次，最后剩 ${left}`,
      );
    } finally {
      await gate.query('rollback').catch(() => {});
      await gate.end();
      await watcher.end();
    }
  }, 50);
});

test('额度用完或没有额度记录时返回 false，不抛错', async () => {
  await withDatabase(async ({ pool }) => {
    await pool.query("insert into quotas values ('user_1', 1)");
    const results: string[] = [];
    for (const userId of ['user_1', 'user_1', 'user_nobody']) {
      try {
        results.push(String(await consumeQuota(pool, userId)));
      } catch (error) {
        results.push(`抛出 ${describeError(error)}`);
      }
    }
    const left = await remaining(pool, 'user_1');
    check(
      results.join('、') === 'true、false、false' && left === 0,
      '额度为 1：第一次扣到，第二次额度已经用完，第三次是没有额度记录的用户。后两次都返回 false，额度不能扣成负数',
      'true、false、false，最后剩 0',
      `${results.join('、')}，最后剩 ${left}`,
    );
  });
});

// ---- 索引 ----

/** 判题数据量小，规划器宁可全表扫描；关掉这几种做法，问的是「有没有不扫全表、不单独排序的执行方式」 */
const INDEX_ONLY = {
  enable_seqscan: 'off',
  enable_bitmapscan: 'off',
  enable_sort: 'off',
  enable_incremental_sort: 'off',
};

interface IndexInfo {
  name: string;
  table: string;
  firstColumn: string;
  definition: string;
}

async function listIndexes(pool: Pool): Promise<IndexInfo[]> {
  const result = await pool.query<IndexInfo>(
    `select c.relname as name, t.relname as table, pg_get_indexdef(i.indexrelid, 1, true) as "firstColumn",
            pg_get_indexdef(i.indexrelid) as definition
     from pg_index i
     join pg_class c on c.oid = i.indexrelid
     join pg_class t on t.oid = i.indrelid
     join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = current_schema()
     order by c.relname`,
  );
  return result.rows;
}

interface IndexSetup {
  pool: Pool;
  before: IndexInfo[];
  added: IndexInfo[];
}

/** 建表、造数据、执行 indexes.sql、ANALYZE */
async function withIndexes(run: (setup: IndexSetup) => Promise<void>): Promise<void> {
  await withDatabase(async ({ pool }) => {
    await pool.query(`
      insert into sessions (id, owner_id, title, created_at, updated_at)
      select 'ses_' || lpad(g::text, 4, '0'), 'user_' || (g % 20), '会话 ' || g,
             timestamptz '2026-01-01' + g * interval '1 hour', timestamptz '2026-01-01' + g * interval '1 hour'
      from generate_series(1, 400) as g;
      insert into messages (id, session_id, role, content, created_at)
      select 'msg_' || lpad(g::text, 5, '0'), 'ses_' || lpad((g % 400 + 1)::text, 4, '0'),
             case when g % 2 = 0 then 'user' else 'assistant' end, '内容 ' || g,
             timestamptz '2026-01-01' + g * interval '1 minute'
      from generate_series(1, 4000) as g`);
    const before = await listIndexes(pool);
    const sql = await readFile(targetFile('indexes.sql'), 'utf8');
    try {
      await pool.query(sql);
    } catch (error) {
      throw new Error(
        `indexes.sql 执行失败，没法检查索引\n期望：在建好表的库里执行成功\n实际：${describeError(error)}`,
        { cause: error },
      );
    }
    await pool.query('analyze');
    const after = await listIndexes(pool);
    const added = after.filter((index) => !before.some((old) => old.name === index.name));
    await run({ pool, before, added });
  });
}

const SLOW = {
  messages: {
    label: '某个会话最近的消息',
    sql: RECENT_MESSAGES,
    values: ['ses_0042', 50],
    leading: 'session_id',
  },
  sessions: {
    label: '会话列表的下一页',
    sql: SESSIONS_PAGE,
    values: ['user_7', '2026-01-10T00:00:00.000Z', 'ses_0200', 20],
    leading: 'owner_id',
  },
} as const;

function indexScans(node: PlanNode, acc: PlanNode[] = []): PlanNode[] {
  if (node['Index Name'] !== undefined) acc.push(node);
  for (const child of node.Plans ?? []) indexScans(child, acc);
  return acc;
}

async function checkSlowQuery(table: keyof typeof SLOW): Promise<void> {
  await withIndexes(async ({ pool }) => {
    const query = SLOW[table];
    const plan = await explain(pool, query.sql, [...query.values], { settings: INDEX_ONLY });
    const indexes = await listIndexes(pool);
    const used = indexScans(plan.plan).map((node) =>
      indexes.find((index) => index.name === node['Index Name']),
    );
    const shown = `执行计划：${plan.text
      .split('\n')
      .map((line) => line.trim())
      .join(' → ')}`;
    check(
      !plan.hasSeqScan(table),
      `「${query.label}」的查询还要扫描整张 ${table} 表：indexes.sql 里没有能按 ${query.leading} 定位的索引`,
      `用索引找到 ${query.leading} 对应的行`,
      shown,
    );
    check(
      used.some((index) => index?.firstColumn === query.leading),
      `「${query.leading} = …」是等值条件，索引的第一列要是 ${query.leading}，才能直接跳到这一段；第一列是别的列时，要把整个索引从头读一遍`,
      `用到第一列是 ${query.leading} 的索引`,
      `用到的索引：${used.map((index) => index?.definition ?? '?').join('；') || '没有'}`,
    );
    check(
      !plan.hasSort(),
      `「${query.label}」的查询还要单独排序：索引在 ${query.leading} 之后的列要和 ORDER BY 的列、顺序一致，读出来就是排好的`,
      '没有 Sort、Incremental Sort 节点',
      shown,
    );
  });
}

test('某个会话最近的消息：用上索引，不扫全表，不单独排序', async () => {
  await checkSlowQuery('messages');
});

test('会话列表的下一页：用上索引，不扫全表，不单独排序', async () => {
  await checkSlowQuery('sessions');
});

test('没有多余的索引：indexes.sql 建的每个索引都被这两条查询用上', async () => {
  await withIndexes(async ({ pool, added }) => {
    const usedNames = new Set<string>();
    for (const query of Object.values(SLOW)) {
      const plan = await explain(pool, query.sql, [...query.values], { settings: INDEX_ONLY });
      for (const name of plan.indexes) usedNames.add(name);
    }
    const unused = added.filter((index) => !usedNames.has(index.name));
    check(
      unused.length === 0,
      '每个索引都会让写入变慢、占用空间。indexes.sql 建的索引里，有的这两条查询都没用上（和另一个索引重复，或者列不对）',
      '每个新建的索引都被用上',
      `没用上的：${unused.map((index) => index.definition).join('；')}`,
    );
  });
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
