// 出自 2.7 分层与依赖注入（lessons/stage-2/2-7-layering-di/tests/session-repository.contract.ts），原样带过来。
// 仓储的约定测试：同一套检查对任何照约定实现的 SessionRepository 都要成立（内存、SQLite、PostgreSQL……）。
// 只通过接口的六个方法观察行为，不读实现内部的数据，也不假设存储是空的：
// 每项检查用自己随机生成的用户编号和会话编号，几项检查可以共用同一个存储。
import { randomBytes } from 'node:crypto';
import { test } from 'vitest';

// 类型照约定写在这里，不从课程代码导入：换到别的课、别的实现时不用改这个文件
export interface ContractSession {
  id: string;
  ownerId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContractMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface ContractRepository {
  create(session: ContractSession): Promise<void>;
  get(id: string): Promise<ContractSession | null>;
  listByOwner(
    ownerId: string,
    page: { limit: number; before?: string },
  ): Promise<ContractSession[]>;
  rename(id: string, title: string, updatedAt: string): Promise<boolean>;
  addMessage(message: ContractMessage): Promise<void>;
  listMessages(sessionId: string): Promise<ContractMessage[]>;
}

export interface ContractOptions<R extends ContractRepository> {
  /** 每项检查结束后调用，用来关闭连接、删临时文件；不写就什么都不做 */
  dispose?: (repository: R) => void | Promise<void>;
  /** 整条用例的时间上限，默认 30 秒 */
  timeoutMs?: number;
}

/**
 * 注册一条名为 name 的用例（name 就是判题输出里的要求），依次跑完全部检查，
 * 没满足的逐项列出。makeRepository 每项检查调用一次，可以每次返回新的存储，也可以返回同一个。
 */
export function describeSessionRepository<R extends ContractRepository>(
  name: string,
  makeRepository: () => R | Promise<R>,
  options: ContractOptions<R> = {},
): void {
  test(
    name,
    async () => {
      const failures: { title: string; problem: Problem }[] = [];
      for (const check of CHECKS) {
        let repository: R | undefined;
        try {
          repository = await makeRepository();
          await check.run(repository, newScope());
        } catch (error) {
          failures.push({ title: check.title, problem: toProblem(error) });
        } finally {
          if (repository !== undefined) await options.dispose?.(repository);
        }
      }
      if (failures.length > 0) throw new Error(formatFailures(name, failures));
    },
    options.timeoutMs ?? 30_000,
  );
}

/** 游标的编码照约定自己写一份：{"u":"<updatedAt>","i":"<id>"} 的 base64url */
export function contractCursor(position: { updatedAt: string; id: string }): string {
  return Buffer.from(JSON.stringify({ u: position.updatedAt, i: position.id })).toString(
    'base64url',
  );
}

// ---- 失败说明 ----

class Problem extends Error {
  readonly expected: string;
  readonly actual: string;

  constructor(message: string, expected: string, actual: string) {
    super(message);
    this.expected = expected;
    this.actual = actual;
  }
}

function toProblem(error: unknown): Problem {
  if (error instanceof Problem) return error;
  const text = error instanceof Error ? `${error.name}：${error.message}` : String(error);
  return new Problem('调用仓储的方法时抛出了错误', '正常返回', `抛出了 ${text}`);
}

function formatFailures(name: string, failures: { title: string; problem: Problem }[]): string {
  const lines = failures.map(({ title, problem }, index) => {
    const extra = index === 0 ? '' : `（期望 ${problem.expected}，实际 ${problem.actual}）`;
    return `${index + 1}. ${title}：${problem.message}${extra}`;
  });
  const first = failures[0]!.problem;
  return [
    `${name}：${CHECKS.length} 项约定里有 ${failures.length} 项没满足，第 1 项的期望和实际见最后两行。`,
    ...lines,
    `期望：${first.expected}`,
    `实际：${first.actual}`,
  ].join('\n');
}

function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Problem(message, expected, actual);
}

async function rejects(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action();
    return false;
  } catch {
    return true;
  }
}

// ---- 测试数据 ----

interface Scope {
  owner: string;
  otherOwner: string;
  /** 同一项检查里的编号共用随机前缀，先后只由后缀决定 */
  sessionId(suffix: string): string;
  messageId(suffix: string): string;
  /** 2030-01-02T03:04:05.000Z 往后 ms 毫秒 */
  time(ms: number): string;
}

function newScope(): Scope {
  const run = randomBytes(6).toString('hex');
  const base = Date.UTC(2030, 0, 2, 3, 4, 5);
  return {
    owner: `user_${run}`,
    otherOwner: `user_${run}_other`,
    sessionId: (suffix) => `ses_${run}_${suffix}`,
    messageId: (suffix) => `msg_${run}_${suffix}`,
    time: (ms) => new Date(base + ms).toISOString(),
  };
}

function session(scope: Scope, suffix: string, ms: number, owner = scope.owner): ContractSession {
  return {
    id: scope.sessionId(suffix),
    ownerId: owner,
    title: `会话 ${suffix}`,
    createdAt: scope.time(ms),
    updatedAt: scope.time(ms),
  };
}

function message(
  scope: Scope,
  sessionId: string,
  suffix: string,
  ms: number,
  role: 'user' | 'assistant' = 'user',
): ContractMessage {
  return {
    id: scope.messageId(suffix),
    sessionId,
    role,
    content: `消息 ${suffix}`,
    createdAt: scope.time(ms),
  };
}

function show(value: unknown): string {
  return JSON.stringify(value);
}

/** 编号里每项检查共用的随机前缀省掉，只显示后缀，如 ses_…_a */
function ids(items: readonly { id: string }[]): string {
  if (items.length === 0) return '（空）';
  return items.map((item) => item.id.replace(/^(ses|msg)_[0-9a-f]{12}_/, '$1_…_')).join('、');
}

/** 照约定的顺序：updatedAt 从新到旧，相同时 id 按字符编码从大到小 */
function newestFirst(a: ContractSession, b: ContractSession): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** 从第一页开始，用上一页最后一条的游标一直翻到取回空页（最多 20 页） */
async function readAllPages(
  repository: ContractRepository,
  ownerId: string,
  limit: number,
): Promise<ContractSession[][]> {
  const pages: ContractSession[][] = [];
  let before: string | undefined;
  for (let i = 0; i < 20; i += 1) {
    const page = await repository.listByOwner(ownerId, {
      limit,
      ...(before === undefined ? {} : { before }),
    });
    check(
      page.length <= limit,
      `listByOwner 返回的条数超过了 limit（${limit}）`,
      `至多 ${limit} 条`,
      `${page.length} 条：${ids(page)}`,
    );
    if (page.length === 0) return pages;
    pages.push(page);
    const last = page.at(-1)!;
    before = contractCursor(last);
  }
  throw new Problem(
    '翻了 20 页还没翻完：游标可能没有起作用',
    '翻到最后一页后返回空数组',
    '一直有数据',
  );
}

// ---- 检查 ----

interface Check {
  title: string;
  run(repository: ContractRepository, scope: Scope): Promise<void>;
}

const CHECKS: readonly Check[] = [
  {
    title: 'create 之后 get 读出同样的五个字段，时间原样返回',
    async run(repository, scope) {
      const saved = session(scope, 'a', 123);
      await repository.create({ ...saved, updatedAt: scope.time(456) });
      const expected = { ...saved, updatedAt: scope.time(456) };
      const read = await repository.get(saved.id);
      check(
        read !== null && sameSession(read, expected),
        'get 读出的会话和 create 存进去的不一样',
        show(expected),
        show(read),
      );
    },
  },
  {
    title: 'get 不存在的编号返回 null',
    async run(repository, scope) {
      const read = await repository.get(scope.sessionId('missing'));
      check(read === null, 'get 一个从没创建过的编号，应当返回 null', 'null', show(read));
    },
  },
  {
    title: 'create 已存在的编号会抛错，原来的会话不变',
    async run(repository, scope) {
      const first = session(scope, 'a', 0);
      await repository.create(first);
      const threw = await rejects(() =>
        repository.create({ ...first, title: '重复的', ownerId: scope.otherOwner }),
      );
      check(threw, '用已存在的编号再 create 一次，应当抛错', '抛错', '正常返回了');
      const read = await repository.get(first.id);
      check(
        read !== null && sameSession(read, first),
        '重复 create 失败后，原来的会话被改掉了',
        show(first),
        show(read),
      );
    },
  },
  {
    title: '改动传进去或读出来的对象，不影响已保存的数据',
    async run(repository, scope) {
      const input = session(scope, 'a', 0);
      const original = { ...input };
      await repository.create(input);
      input.title = '改了传进去的对象';
      const read = await repository.get(original.id);
      if (read !== null) read.title = '改了读出来的对象';
      const listed = await repository.listByOwner(scope.owner, { limit: 10 });
      for (const item of listed) item.title = '改了列表里的对象';
      const again = await repository.get(original.id);
      check(
        again !== null && sameSession(again, original),
        '仓储里保存的是调用方手上的同一个对象，调用方一改，保存的数据也跟着变了',
        show(original),
        show(again),
      );
    },
  },
  {
    title: 'listByOwner 只返回这个用户的会话，按 updatedAt 从新到旧',
    async run(repository, scope) {
      const mine = [session(scope, 'a', 300), session(scope, 'b', 100), session(scope, 'c', 200)];
      for (const item of mine) await repository.create(item);
      await repository.create(session(scope, 'z', 400, scope.otherOwner));
      const listed = await repository.listByOwner(scope.owner, { limit: 10 });
      const expected = mine.toSorted(newestFirst);
      check(
        ids(listed) === ids(expected),
        'listByOwner 返回的会话或顺序不对',
        ids(expected),
        ids(listed),
      );
    },
  },
  {
    title: 'updatedAt 相同时按 id 从大到小，按字符编码比较（大小写、- 和 _ 都算）',
    async run(repository, scope) {
      // 字符编码的顺序：- < 0 < B < _ < a。按语言习惯排序（忽略大小写和标点）会排错
      const suffixes = ['B', 'a', '-x', '_y', '0'];
      for (const suffix of suffixes) await repository.create(session(scope, suffix, 0));
      const listed = await repository.listByOwner(scope.owner, { limit: 10 });
      const expected = suffixes.map((suffix) => session(scope, suffix, 0)).toSorted(newestFirst);
      check(
        ids(listed) === ids(expected),
        'updatedAt 相同的会话没有按 id 的字符编码从大到小排（数据库要按二进制比较，PostgreSQL 写 collate "C"）',
        ids(expected),
        ids(listed),
      );
    },
  },
  {
    title: '用上一页最后一条的游标翻页，不重不漏，时间相同的一组被分在两页也一样',
    async run(repository, scope) {
      // 7 条里有 5 条 updatedAt 相同，每页 2 条，页边界会落在这一组中间
      const all = [
        session(scope, 'a', 500),
        session(scope, 'b', 100),
        session(scope, 'c', 100),
        session(scope, 'd', 100),
        session(scope, 'e', 100),
        session(scope, 'f', 100),
        session(scope, 'g', 0),
      ];
      for (const item of all) await repository.create(item);
      const pages = await readAllPages(repository, scope.owner, 2);
      const expected = all.toSorted(newestFirst);
      check(
        ids(pages.flat()) === ids(expected),
        '把各页按顺序接起来，和一次取全部的结果不一样',
        ids(expected),
        pages.map((page) => `[${ids(page)}]`).join(' '),
      );
    },
  },
  {
    title: '游标只表示位置：游标那一条被改名挪到最前，翻页照样从原来的位置继续',
    async run(repository, scope) {
      const all = [session(scope, 'c', 300), session(scope, 'b', 200), session(scope, 'a', 100)];
      for (const item of all) await repository.create(item);
      const first = await repository.listByOwner(scope.owner, { limit: 1 });
      check(ids(first) === ids([all[0]!]), '第一页不对', ids([all[0]!]), ids(first));
      await repository.rename(all[0]!.id, '改过名', scope.time(900));
      const next = await repository.listByOwner(scope.owner, {
        limit: 10,
        before: contractCursor(all[0]!),
      });
      check(
        ids(next) === ids(all.slice(1)),
        '游标是上一页最后一条当时的 { updatedAt, id }，应当按这两个值定位，而不是按编号去查它现在的位置',
        ids(all.slice(1)),
        ids(next),
      );
    },
  },
  {
    title: 'limit 大于剩下的条数时只返回剩下的，翻过最后一条后返回空数组',
    async run(repository, scope) {
      const all = [session(scope, 'b', 200), session(scope, 'a', 100)];
      for (const item of all) await repository.create(item);
      const page = await repository.listByOwner(scope.owner, { limit: 50 });
      check(ids(page) === ids(all), 'limit 大于总条数时应当返回全部', ids(all), ids(page));
      const after = await repository.listByOwner(scope.owner, {
        limit: 50,
        before: contractCursor(all[1]!),
      });
      check(after.length === 0, '最后一条之后应当没有数据', '（空）', ids(after));
      const nobody = await repository.listByOwner(scope.otherOwner, { limit: 50 });
      check(nobody.length === 0, '没有会话的用户应当返回空数组', '（空）', ids(nobody));
    },
  },
  {
    title: 'rename 改标题和 updatedAt 并返回 true，会话不存在时返回 false',
    async run(repository, scope) {
      const saved = session(scope, 'a', 0);
      await repository.create(saved);
      const renamed = await repository.rename(saved.id, '新标题', scope.time(777));
      check(renamed === true, '会话存在时 rename 应当返回 true', 'true', show(renamed));
      const expected = { ...saved, title: '新标题', updatedAt: scope.time(777) };
      const read = await repository.get(saved.id);
      check(
        read !== null && sameSession(read, expected),
        'rename 之后读出的会话不对：要改 title 和 updatedAt，其余不变',
        show(expected),
        show(read),
      );
      const missing = await repository.rename(
        scope.sessionId('missing'),
        '新标题',
        scope.time(777),
      );
      check(missing === false, '会话不存在时 rename 应当返回 false', 'false', show(missing));
      const ghost = await repository.get(scope.sessionId('missing'));
      check(ghost === null, 'rename 不存在的会话后，这个会话不应当被创建出来', 'null', show(ghost));
    },
  },
  {
    title: 'addMessage 只写消息，不改会话的 updatedAt',
    async run(repository, scope) {
      const saved = session(scope, 'a', 0);
      await repository.create(saved);
      await repository.addMessage(message(scope, saved.id, 'a', 5000));
      const read = await repository.get(saved.id);
      check(
        read !== null && read.updatedAt === saved.updatedAt,
        'addMessage 改了会话的 updatedAt',
        saved.updatedAt,
        read?.updatedAt ?? 'null',
      );
    },
  },
  {
    title: 'addMessage 给不存在的会话会抛错，也不会留下消息',
    async run(repository, scope) {
      const missing = scope.sessionId('missing');
      const threw = await rejects(() => repository.addMessage(message(scope, missing, 'a', 0)));
      check(threw, '会话不存在时 addMessage 应当抛错', '抛错', '正常返回了');
      const listed = await repository.listMessages(missing);
      check(listed.length === 0, 'addMessage 失败后不应当留下消息', '（空）', ids(listed));
    },
  },
  {
    title: 'listMessages 只返回这个会话的消息，按 createdAt 从旧到新，时间相同按 id 从小到大',
    async run(repository, scope) {
      const target = session(scope, 'a', 0);
      const other = session(scope, 'b', 0);
      await repository.create(target);
      await repository.create(other);
      const written = [
        message(scope, target.id, 'c', 200, 'assistant'),
        // 同一时刻的三条故意不按 id 顺序插入：没按 id 排的实现会按插入顺序返回
        message(scope, target.id, 'a', 100),
        message(scope, target.id, 'B', 100),
        message(scope, target.id, '_y', 100),
        message(scope, target.id, '-x', 300, 'assistant'),
      ];
      for (const item of written) await repository.addMessage(item);
      await repository.addMessage(message(scope, other.id, 'z', 50));
      const expected = written.toSorted((a, b) =>
        a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? -1 : 1) : a.id < b.id ? -1 : 1,
      );
      const listed = await repository.listMessages(target.id);
      check(
        ids(listed) === ids(expected),
        'listMessages 返回的消息或顺序不对',
        ids(expected),
        ids(listed),
      );
      const first = listed[0];
      check(
        first !== undefined && show(sortKeys(first)) === show(sortKeys(expected[0]!)),
        'listMessages 读出的消息和 addMessage 写进去的字段不一样',
        show(expected[0]),
        show(first),
      );
    },
  },
  {
    title: 'listMessages 对不存在的会话返回空数组',
    async run(repository, scope) {
      const listed = await repository.listMessages(scope.sessionId('missing'));
      check(
        Array.isArray(listed) && listed.length === 0,
        '会话不存在时 listMessages 应当返回空数组，而不是抛错或返回 null',
        '[]',
        show(listed),
      );
    },
  },
];

/** 只比较约定里的五个字段：实现多带的字段不算错 */
function sameSession(a: ContractSession, b: ContractSession): boolean {
  return (
    a.id === b.id &&
    a.ownerId === b.ownerId &&
    a.title === b.title &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt
  );
}

function sortKeys(value: ContractMessage): Record<string, unknown> {
  return {
    id: value.id,
    sessionId: value.sessionId,
    role: value.role,
    content: value.content,
    createdAt: value.createdAt,
  };
}
