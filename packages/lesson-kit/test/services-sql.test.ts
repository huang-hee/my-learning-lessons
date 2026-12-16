import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  explain,
  recordQueries,
  startPostgres,
  type PostgresService,
} from '../src/services/index.ts';
import { cleanEnv, localPostgres, NO_POSTGRES } from './services-helpers.ts';

describe.skipIf(localPostgres === undefined)(`SQL 断言工具${NO_POSTGRES}`, () => {
  let pg: PostgresService;
  let pool: Pool;

  beforeAll(async () => {
    pg = await startPostgres({ env: cleanEnv(), sources: ['local'] });
    pool = new Pool({ connectionString: pg.url, max: 3 });
    await pool.query(`
      CREATE TABLE sessions (id int PRIMARY KEY, owner_id int NOT NULL);
      CREATE TABLE messages (
        id int PRIMARY KEY,
        session_id int NOT NULL REFERENCES sessions (id),
        created_at timestamptz NOT NULL,
        content text NOT NULL
      );
      INSERT INTO sessions SELECT n, n % 50 FROM generate_series(1, 500) AS n;
      INSERT INTO messages
        SELECT n, (n % 500) + 1, timestamptz '2026-01-01' + n * interval '1 second', 'm' || n
        FROM generate_series(1, 50000) AS n;
      CREATE INDEX messages_session_created_idx ON messages (session_id, created_at);
      ANALYZE sessions;
      ANALYZE messages;
    `);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await pg?.stop();
  });

  it('recordQueries 记下连接池执行的每条语句，能数出 N+1', async () => {
    const recorder = recordQueries(pool);
    // N+1：先查会话，再逐个查消息
    const sessions = (
      await pool.query<{ id: number }>('SELECT id FROM sessions WHERE owner_id = $1', [7])
    ).rows;
    for (const session of sessions) {
      await pool.query('SELECT count(*) FROM messages WHERE session_id = $1', [session.id]);
    }
    expect(sessions.length).toBe(10);
    expect(recorder.count()).toBe(11);
    expect(recorder.queries[1]).toEqual({
      text: 'SELECT count(*) FROM messages WHERE session_id = $1',
      values: [sessions[0]!.id],
    });

    recorder.clear();
    await pool.query({
      text: 'SELECT s.id, count(m.id) FROM sessions s LEFT JOIN messages m ON m.session_id = s.id WHERE s.owner_id = $1 GROUP BY s.id',
      values: [7],
    });
    expect(recorder.count()).toBe(1);
    recorder.stop();
  });

  it('connect 借出的连接上执行的语句也记下；事务控制语句默认不计数；stop 后不再记录', async () => {
    const recorder = recordQueries(pool);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE sessions SET owner_id = owner_id WHERE id = 1');
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    expect(recorder.count()).toBe(1);
    expect(recorder.count({ includeTransactionControl: true })).toBe(3);
    recorder.stop();
    await pool.query('SELECT 1');
    expect(recorder.count({ includeTransactionControl: true })).toBe(3);
    // 恢复后连接上没有留下包装过的 query
    const again = await pool.connect();
    expect(Object.prototype.hasOwnProperty.call(again, 'query')).toBe(false);
    again.release();
  });

  it('explain 看出用了哪个索引、没有全表扫描、不需要单独排序', async () => {
    const plan = await explain(
      pool,
      'SELECT * FROM messages WHERE session_id = $1 ORDER BY created_at DESC LIMIT 20',
      [42],
    );
    expect(plan.usesIndex('messages_session_created_idx')).toBe(true);
    expect(plan.hasSeqScan()).toBe(false);
    expect(plan.hasSort()).toBe(false);
    expect(plan.text).toContain('using messages_session_created_idx on messages');
  });

  it('explain 看出全表扫描和单独排序', async () => {
    const plan = await explain(
      pool,
      'SELECT * FROM messages WHERE content = $1 ORDER BY created_at',
      ['m1'],
    );
    expect(plan.hasSeqScan('messages')).toBe(true);
    expect(plan.seqScans).toEqual(['messages']);
    expect(plan.hasSort()).toBe(true);
    expect(plan.indexes).toEqual([]);
  });

  it('settings 只对这次 EXPLAIN 生效；analyze 在事务里执行并回滚，不改数据', async () => {
    // 几乎取全表时规划器选全表扫描；关掉 enable_seqscan 后改用索引
    const wide = 'SELECT * FROM messages WHERE session_id > $1';
    expect((await explain(pool, wide, [1])).hasSeqScan('messages')).toBe(true);
    const forced = await explain(pool, wide, [1], { settings: { enable_seqscan: 'off' } });
    expect(forced.hasSeqScan()).toBe(false);
    expect(forced.usesIndex('messages_session_created_idx')).toBe(true);
    const setting = await pool.query<{ value: string }>(
      "SELECT current_setting('enable_seqscan') AS value",
    );
    expect(setting.rows[0]!.value).toBe('on');

    const analyzed = await explain(pool, 'DELETE FROM messages WHERE session_id = $1', [3], {
      analyze: true,
    });
    expect(analyzed.plan['Actual Rows']).toBeDefined();
    const left = await pool.query<{ count: string }>(
      'SELECT count(*) FROM messages WHERE session_id = 3',
    );
    expect(Number(left.rows[0]!.count)).toBe(100);
  });

  it('传入已经在事务里的连接时只撤销 explain 自己做的，不回滚调用方的事务', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO sessions VALUES (100001, 1)');
      const plan = await explain(client, 'DELETE FROM sessions WHERE id = $1', [100001], {
        analyze: true,
        settings: { enable_seqscan: 'off' },
      });
      expect(plan.plan['Actual Rows']).toBeDefined();
      // 调用方的事务还在，插入的行还在（DELETE 被撤销了），参数也恢复了
      expect(client.getTransactionStatus()).toBe('T');
      const row = await client.query('SELECT id FROM sessions WHERE id = 100001');
      expect(row.rows).toHaveLength(1);
      const setting = await client.query<{ value: string }>(
        "SELECT current_setting('enable_seqscan') AS value",
      );
      expect(setting.rows[0]!.value).toBe('on');
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('EXPLAIN 自己出错时报原来的错，连接照常还回池里可用', async () => {
    const error = await explain(pool, 'SELECT * FROM no_such_table', [], { analyze: true }).then(
      () => undefined,
      (caught: unknown) => caught as Error,
    );
    expect(error?.message).toContain('no_such_table');
    const ok = await pool.query('SELECT 1 AS n');
    expect(ok.rows[0]).toEqual({ n: 1 });
  });
});
