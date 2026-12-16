import type { Client, Pool, PoolClient } from 'pg';

/**
 * 判题里断言 SQL 用的两个小工具：
 * - recordQueries：记下一个连接池（或单个连接）执行过的语句，用来数 N+1；
 * - explain：跑 EXPLAIN (FORMAT JSON)，列出用到的索引、全表扫描的表、单独的排序节点。
 * 只依赖 pg 的类型，不在运行时加载 pg：传进来的连接池由判题自己创建。
 */

export type Queryable = Pool | Client | PoolClient;

export interface RecordedQuery {
  text: string;
  values?: readonly unknown[];
}

export interface QueryRecorder {
  /** 按执行顺序记下的语句 */
  readonly queries: readonly RecordedQuery[];
  /** 语句条数；默认不算 BEGIN、COMMIT、ROLLBACK、SAVEPOINT 这类事务控制语句 */
  count(options?: { includeTransactionControl?: boolean }): number;
  /** 清空已记下的，继续记录 */
  clear(): void;
  /** 停止记录，恢复原来的 query 方法 */
  stop(): void;
}

const TRANSACTION_CONTROL =
  /^\s*(BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE|SET\s+TRANSACTION|SET\s+LOCAL)\b/i;

export function isTransactionControl(text: string): boolean {
  return TRANSACTION_CONTROL.test(text);
}

function isPool(target: Queryable): target is Pool {
  return typeof (target as Pool).totalCount === 'number';
}

type QueryFn = (...args: unknown[]) => unknown;

function describeQuery(args: unknown[]): RecordedQuery {
  const [config, values] = args;
  if (typeof config === 'string') {
    return Array.isArray(values) ? { text: config, values } : { text: config };
  }
  const object = (config ?? {}) as { text?: unknown; values?: unknown };
  const text = typeof object.text === 'string' ? object.text : String(config);
  const recorded = Array.isArray(values)
    ? values
    : Array.isArray(object.values)
      ? object.values
      : undefined;
  return recorded === undefined ? { text } : { text, values: recorded };
}

/**
 * 记录 target 上执行的语句。连接池的 query、connect 拿到的连接、Drizzle 这类基于 pg 的库发出的语句都会记下。
 * 连接池上记录的是每条连接的 query：在开始记录之前就已经借出、还没归还的连接不会被记录。
 */
export function recordQueries(target: Pool | Client): QueryRecorder {
  const queries: RecordedQuery[] = [];
  const patched = new Map<object, boolean>();
  let active = true;

  const patch = (client: Client | PoolClient) => {
    if (patched.has(client)) return;
    // 记下实例上原本有没有自己的 query（一般没有，用的是原型上的方法），恢复时据此处理
    patched.set(client, Object.prototype.hasOwnProperty.call(client, 'query'));
    const original = (client as unknown as { query: QueryFn }).query;
    const wrapped: QueryFn = function (this: unknown, ...args: unknown[]) {
      if (active) queries.push(describeQuery(args));
      return original.apply(this, args);
    };
    (client as unknown as { query: QueryFn }).query = wrapped;
    (wrapped as unknown as { original: QueryFn }).original = original;
  };

  const onAcquire = (client: PoolClient) => patch(client);
  if (isPool(target)) {
    target.on('acquire', onAcquire);
    // 已经在池里的空闲连接：下次借出时会触发 acquire，这里先处理掉，免得漏记
    const existing = (target as unknown as { _clients?: unknown })._clients;
    if (Array.isArray(existing)) for (const client of existing as PoolClient[]) patch(client);
  } else {
    patch(target);
  }

  return {
    queries,
    count(options = {}) {
      return options.includeTransactionControl === true
        ? queries.length
        : queries.filter((query) => !isTransactionControl(query.text)).length;
    },
    clear() {
      queries.length = 0;
    },
    stop() {
      if (!active) return;
      active = false;
      if (isPool(target)) target.off('acquire', onAcquire);
      for (const [client, hadOwn] of patched) {
        const current = (client as { query: QueryFn & { original?: QueryFn } }).query;
        if (hadOwn) (client as { query: QueryFn }).query = current.original ?? current;
        else delete (client as { query?: QueryFn }).query;
      }
      patched.clear();
    },
  };
}

export interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Sort Key'?: string[];
  Plans?: PlanNode[];
  [key: string]: unknown;
}

export interface PlanSummary {
  /** EXPLAIN 输出的根节点 */
  plan: PlanNode;
  /** 用到的索引名（Index Scan、Index Only Scan、Bitmap Index Scan） */
  indexes: string[];
  /** 做了全表扫描（Seq Scan）的表名 */
  seqScans: string[];
  /** 单独的排序节点（Sort、Incremental Sort）；索引已经有序时不会出现 */
  sorts: PlanNode[];
  /** 计划树里出现的全部节点类型，按先序遍历 */
  nodeTypes: string[];
  /** 缩进的计划树，写失败说明时用，如「Index Scan using messages_session_idx on messages」 */
  text: string;
  usesIndex(name: string): boolean;
  /** 不给表名时看有没有任何全表扫描 */
  hasSeqScan(table?: string): boolean;
  hasSort(): boolean;
}

export interface ExplainOptions {
  /**
   * 真的执行一遍（EXPLAIN ANALYZE），计划里带实际行数和耗时。
   * 在一个事务里执行、最后回滚，INSERT、UPDATE、DELETE 不会真的改数据。
   */
  analyze?: boolean;
  /**
   * 只对这次 EXPLAIN 生效的参数，如 { enable_seqscan: 'off' }（数据太少时规划器宁可全表扫描，
   * 用它确认「索引能用上」）。同样在事务里用 SET LOCAL 设置、最后回滚，不影响这条连接之后的语句。
   */
  settings?: Record<string, string | number | boolean>;
}

const INDEX_NODES = new Set(['Index Scan', 'Index Only Scan', 'Bitmap Index Scan']);
const SORT_NODES = new Set(['Sort', 'Incremental Sort']);

export function summarizePlan(plan: PlanNode): PlanSummary {
  const indexes: string[] = [];
  const seqScans: string[] = [];
  const sorts: PlanNode[] = [];
  const nodeTypes: string[] = [];
  const lines: string[] = [];
  const walk = (node: PlanNode, depth: number) => {
    const type = node['Node Type'];
    nodeTypes.push(type);
    const index = node['Index Name'];
    const relation = node['Relation Name'];
    if (INDEX_NODES.has(type) && index !== undefined) indexes.push(index);
    if (type === 'Seq Scan' && relation !== undefined) seqScans.push(relation);
    if (SORT_NODES.has(type)) sorts.push(node);
    const parts = [type];
    if (index !== undefined) parts.push(`using ${index}`);
    if (relation !== undefined) parts.push(`on ${relation}`);
    if (SORT_NODES.has(type) && node['Sort Key'] !== undefined) {
      parts.push(`(${node['Sort Key'].join(', ')})`);
    }
    lines.push(`${'  '.repeat(depth)}${parts.join(' ')}`);
    for (const child of node.Plans ?? []) walk(child, depth + 1);
  };
  walk(plan, 0);
  return {
    plan,
    indexes,
    seqScans,
    sorts,
    nodeTypes,
    text: lines.join('\n'),
    usesIndex: (name) => indexes.includes(name),
    hasSeqScan: (table) => (table === undefined ? seqScans.length > 0 : seqScans.includes(table)),
    hasSort: () => sorts.length > 0,
  };
}

/**
 * 对一条查询跑 EXPLAIN (FORMAT JSON) 并汇总。values 是 $1、$2 的参数，和执行查询时一样传。
 * 规划器按表的统计信息选计划：造完数据后先 ANALYZE 这张表，结论才稳定。
 */
export async function explain(
  db: Queryable,
  sql: string,
  values: readonly unknown[] = [],
  options: ExplainOptions = {},
): Promise<PlanSummary> {
  const statement = `EXPLAIN (FORMAT JSON${options.analyze === true ? ', ANALYZE' : ''}) ${sql}`;
  const settings = Object.entries(options.settings ?? {});
  const isolate = options.analyze === true || settings.length > 0;

  const client: Client | PoolClient = isPool(db) ? await db.connect() : db;
  // 调用方传进来的连接可能已经在事务里（如判题先 BEGIN 再看计划）：这时用保存点，只撤销 explain 自己做的，
  // 不把调用方的事务回滚掉；事务已经出错（E）时什么都执行不了，直接说明
  const status = client.getTransactionStatus();
  if (status === 'E') {
    if (isPool(db)) (client as PoolClient).release();
    throw new Error('这个连接上的事务已经出错，先 ROLLBACK 再调用 explain');
  }
  const nested = status === 'T';
  const begin = nested ? 'SAVEPOINT mll_explain' : 'BEGIN';
  const undo = nested
    ? 'ROLLBACK TO SAVEPOINT mll_explain; RELEASE SAVEPOINT mll_explain'
    : 'ROLLBACK';

  let summary: PlanSummary | undefined;
  let failure: Error | undefined;
  let broken: Error | undefined;
  try {
    if (isolate) await client.query(begin);
    try {
      for (const [name, value] of settings) {
        // set_config 的第三个参数 true 等于 SET LOCAL：事务（或回滚到保存点）结束就失效
        await client.query('SELECT set_config($1, $2, true)', [name, String(value)]);
      }
      const result = await client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(statement, [
        ...values,
      ]);
      const plan = result.rows[0]?.['QUERY PLAN'][0]?.Plan;
      if (plan === undefined) throw new Error(`EXPLAIN 没有返回执行计划：${sql}`);
      summary = summarizePlan(plan);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    if (isolate) {
      try {
        await client.query(undo);
      } catch (error) {
        // 撤销失败说明连接已经坏了：不盖掉原来的错误；坏连接不还回池里
        broken = error instanceof Error ? error : new Error(String(error));
        failure ??= broken;
      }
    }
  } catch (error) {
    // 连 BEGIN / SAVEPOINT 都失败了：同样当作坏连接
    broken = error instanceof Error ? error : new Error(String(error));
    failure ??= broken;
  } finally {
    if (isPool(db)) (client as PoolClient).release(broken);
  }
  if (failure !== undefined) throw failure;
  return summary!;
}
