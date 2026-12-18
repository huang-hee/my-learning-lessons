import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { constants, type DatabaseSync } from 'node:sqlite';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import { withPolicyClient } from '../starter/src/client.ts';
import { withReportFixture } from '../starter/src/fixture.ts';
import type * as Server from '../solution/src/index.ts';
import type * as Limiter from '../solution/src/limit.ts';
import type * as Report from '../solution/src/report.ts';

const target = process.env.LESSON_TARGET ?? join(import.meta.dirname, '..', 'solution');
class ModuleLoadError extends Error {}

async function loadModule<T>(file: string): Promise<T> {
  try {
    return (await import(join(target, file))) as T;
  } catch (error) {
    throw new ModuleLoadError('无法加载 ' + file + '，请检查导入和模块初始化', { cause: error });
  }
}

function describe(value: unknown): string {
  return inspect(value, { breakLength: Infinity, compact: true, customInspect: false });
}

function verify(name: string, guidance: string, run: () => unknown) {
  test(name, async () => {
    try {
      await run();
    } catch (error) {
      if (error instanceof ModuleLoadError) {
        throw new Error(error.message + '\n期望：' + name + '\n实际：练习模块加载中断', {
          cause: error,
        });
      }
      const details = error instanceof Error && error.message ? error.message : describe(error);
      throw new Error(`${guidance}\n期望：${name}\n实际：${details}`, { cause: error });
    }
  });
}

function equal(actual: unknown, expected: unknown, context: string) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${context}得到 ${describe(actual)}，应为 ${describe(expected)}`);
  }
}

const invalidArgs = [
  {},
  { version: '2' },
  { version: 1.5 },
  { version: 0 },
  { version: -1 },
  { version: Number.MAX_SAFE_INTEGER + 1 },
  { version: 2, library: 'finance' },
];

const version2 = {
  library: 'travel',
  documentId: 'expense-policy',
  version: 2,
  nightlyLimitMinor: 65_000,
  currency: 'CNY',
  updatedAt: '2025-07-01T00:00:00.000Z',
};

async function withReader<T>(
  run: (db: DatabaseSync) => T | Promise<T>,
  configure?: (db: DatabaseSync) => void,
): Promise<T> {
  const { openReport } = await loadModule<typeof Report>('src/report.ts');
  return withReportFixture(async (path) => {
    const db = openReport(path);
    try {
      return await run(db);
    } finally {
      if (db.isOpen) db.close();
    }
  }, configure);
}

async function withTool<T>(
  db: DatabaseSync,
  run: (client: Client) => Promise<T>,
  now?: () => number,
): Promise<T> {
  const { createPolicyServer } = await loadModule<typeof Server>('src/index.ts');
  return withPolicyClient(createPolicyServer(db, now), run);
}

async function call(client: Client, args: Record<string, unknown>) {
  const response = await client.callTool({
    name: 'lookup_travel_policy',
    arguments: args,
  });
  return CallToolResultSchema.parse(response);
}

function addFinanceVersion(db: DatabaseSync) {
  db.exec(`
    INSERT INTO policy_archive VALUES
      ('finance', 'expense-policy', 4, 88000, 'CNY', 1751328000, '财务专有版本');
  `);
}

function observeDatabaseActions(db: DatabaseSync) {
  let actions = 0;
  // 重新安装授权器会让 SQLite 重新编译缓存语句，下次执行时同样能观察到。
  db.setAuthorizer(() => {
    actions += 1;
    return constants.SQLITE_OK;
  });
  return () => actions;
}

function parseText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function verifyText(result: CallToolResult, context: string) {
  const item = result.content.find((entry) => entry.type === 'text');
  equal(item && parseText(item.text), result.structuredContent, context);
}

function verifyUnavailable(result: CallToolResult, context: string) {
  const { isError, structuredContent, content, _meta, ...extra } = result;
  const unavailable = { status: 'unavailable' };
  equal([isError, structuredContent], [true, unavailable], context);
  equal(extra, {}, '故障结果附带的额外数据');
  equal(_meta ?? {}, {}, '故障结果的元数据');
  equal(content.length > 0, true, '故障结果包含可读的文本内容');
  for (const item of content) {
    if (item.type !== 'text') {
      throw new Error('故障结果只允许文本内容，收到 ' + describe(item));
    }
    // SDK 已验证标准注解，_meta 仍能携带业务数据。
    equal(item._meta ?? {}, {}, '故障结果的文本元数据');
    equal(parseText(item.text), unavailable, '故障文本只能包含通用错误');
  }
}

verify('SQLite 连接在数据库层拒绝写入，缺失文件时拒绝打开', '检查打开文件时的连接选项', () =>
  withReportFixture(async (path) => {
    const { openReport } = await loadModule<typeof Report>('src/report.ts');
    const db = openReport(path);
    try {
      const tryWrite = () => {
        try {
          db.exec('UPDATE policy_archive SET nightly_fen = 10 WHERE doc_ver = 2');
          return '执行成功';
        } catch (error) {
          return error instanceof Error && 'errcode' in error ? error.errcode : String(error);
        }
      };
      equal(tryWrite(), 8, '执行原生 UPDATE（应收到 SQLITE_READONLY）');
    } finally {
      db.close();
    }

    const missing = join(dirname(path), 'missing.sqlite');
    let opened = false;
    try {
      const other = openReport(missing);
      opened = true;
      other.close();
    } catch {
      // 只读连接无法打开不存在的文件。
    }
    equal([opened, existsSync(missing)], [false, false], '尝试打开不存在的数据库');
  }),
);

verify(
  '返回指定差旅版本的证据，保留分并将 Unix 秒转为 UTC',
  '检查查询过滤与逐字段映射，查询时排除内部备注',
  () =>
    withReader(
      async (db) => {
        const { findPolicy } = await loadModule<typeof Report>('src/report.ts');
        let internalReads = 0;
        db.setAuthorizer((action, table, column) => {
          if (
            action === constants.SQLITE_READ &&
            table === 'policy_archive' &&
            column === 'internal_note'
          ) {
            internalReads += 1;
            return constants.SQLITE_DENY;
          }
          return constants.SQLITE_OK;
        });
        try {
          equal(
            findPolicy(db, 2),
            { ...version2, nightlyLimitMinor: 65975, updatedAt: '2025-07-01T00:00:01.000Z' },
            '查询第二版（更换合成样本）',
          );
          equal(
            findPolicy(db, 1),
            {
              ...version2,
              version: 1,
              nightlyLimitMinor: 50_000,
              updatedAt: '2025-01-01T00:00:00.000Z',
            },
            '查询第一版',
          );
        } finally {
          equal(internalReads, 0, '查询对内部备注 internal_note 发起的读取次数');
        }
      },
      (db) => {
        db.exec(`UPDATE policy_archive
      SET nightly_fen = 65975, updated_epoch_s = updated_epoch_s + 1
      WHERE lib_code = 'travel' AND doc_code = 'expense-policy' AND doc_ver = 2`);
      },
    ),
);

verify('指定版本缺失时不回退到另一版本或另一份制度', '按确切版本和文档查找后处理空行', () =>
  withReader(async (db) => {
    const { findPolicy } = await loadModule<typeof Report>('src/report.ts');
    equal(findPolicy(db, 3), undefined, '第 3 版只出现在差旅库的另一个文档');
    equal(findPolicy(db, 4), undefined, '第 4 版只出现在财务库的同名文档');
  }, addFinanceVersion),
);

verify(
  '任意一秒最多放行两次，超额时按最早到期时间给出等待毫秒',
  '检查滑动窗口的过期判断',
  async () => {
    const { createLimiter } = await loadModule<typeof Limiter>('src/limit.ts');
    let time = 0;
    const take = createLimiter(() => time);
    time = 950;
    equal(take(), 0, '950ms 第一次调用');
    time = 999;
    equal(take(), 0, '999ms 第二次调用');
    time = 1000;
    equal(take(), 950, '跨整秒后再次调用');
    time = 1949.75;
    equal(take(), 1, '距开放还有 0.25ms 时再次调用');
    time = 1950;
    equal(take(), 0, '第一条刚好过期时再次调用');
    equal(take(), 49, '第二条记录尚未过期时再次调用');
  },
);

verify('限流额度随实例独立，并在过期后恢复', '把窗口记录放进创建限流器的函数', async () => {
  const { createLimiter } = await loadModule<typeof Limiter>('src/limit.ts');
  let time = 100;
  const first = createLimiter(() => time);
  const second = createLimiter(() => time);
  equal([first(), first(), first(), second()], [0, 0, 1000, 0], '同刻调用两个限流器');
  time = 1100;
  equal([first(), first(), first(), second()], [0, 0, 1000, 0], '原有记录过期后调用');
});

verify('MCP 客户端能发现唯一的只读工具，公开输入只有版本', '检查 registerTool 的元数据', () =>
  withReader((db) =>
    withTool(db, async (client) => {
      const { tools } = await client.listTools();
      equal(
        tools.map(({ name }) => name),
        ['lookup_travel_policy'],
        '工具清单',
      );
      const tool = tools[0]!;
      equal(tool.annotations?.readOnlyHint, true, '工具的只读提示');
      equal(Object.keys(tool.inputSchema.properties ?? {}), ['version'], '公开参数');
      equal(tool.inputSchema.required, ['version'], '必填字段');
      const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      for (const version of [1, Number.MAX_SAFE_INTEGER]) {
        equal(validate({ version }).valid, true, '工具公布的版号范围');
      }
      for (const args of invalidArgs) {
        equal(validate(args).valid, false, '工具公布的参数约束对 ' + describe(args) + ' 的校验');
      }
    }),
  ),
);

verify('MCP 仅接受正整数版本，命中与缺失都返回可判读结果', '先校验输入，再区分命中和缺失', () =>
  withReader(async (db) => {
    let time = 0;
    await withTool(
      db,
      async (client) => {
        const databaseActions = observeDatabaseActions(db);
        for (const args of invalidArgs) {
          const context = '提交参数 ' + describe(args);
          equal((await call(client, args)).isError, true, context);
          equal(databaseActions(), 0, context + ' 时的数据库操作数');
        }

        const found = await call(client, { version: 2 });
        equal(found.isError === true, false, '查到制度时的工具状态');
        equal(found.structuredContent, { status: 'found', ...version2 }, '查到制度时的结构化结果');
        verifyText(found, '查到制度时的文本结果');

        for (const version of [3, 4]) {
          const missing = await call(client, { version });
          equal(missing.isError === true, false, '制度缺失时的工具状态');
          equal(
            missing.structuredContent,
            { status: 'not_found' },
            '缺失版本 ' + version + ' 的结构化结果',
          );
          verifyText(missing, '缺失版本 ' + version + ' 的文本结果');
          time += 1000;
        }
      },
      () => time,
    );
  }, addFinanceVersion),
);

verify(
  'MCP 超额先拒绝查询，数据库故障只返回通用错误',
  '先判断限流，再查库并把查询或字段映射异常转成通用故障结果',
  async () => {
    await withReader(async (db) => {
      let time = 0;
      await withTool(
        db,
        async (client) => {
          await call(client, { version: 3 });
          await call(client, { version: 2 });
          const databaseActions = observeDatabaseActions(db);
          const blocked = await call(client, { version: 2 });
          equal(
            [blocked.isError, blocked.structuredContent],
            [true, { status: 'rate_limited', retryAfterMs: 1000 }],
            '额度已用尽时调用',
          );
          equal(databaseActions(), 0, '超额请求期间的数据库操作数');
          verifyText(blocked, '超额请求的文本结果');

          time = 1000;
          db.close();
          verifyUnavailable(await call(client, { version: 2 }), '读取已关闭的库');
        },
        () => time,
      );
    });

    await withReader(
      (db) =>
        withTool(db, async (client) => {
          verifyUnavailable(await call(client, { version: 2 }), '读取币种不符合契约的记录');
        }),
      (db) => {
        db.exec(`
          UPDATE policy_archive SET ccy = 'USD'
          WHERE lib_code = 'travel' AND doc_code = 'expense-policy' AND doc_ver = 2;
        `);
      },
    );
  },
);
