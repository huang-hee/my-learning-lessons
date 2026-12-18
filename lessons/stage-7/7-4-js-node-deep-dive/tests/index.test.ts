import { dirname, join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { collectEvidence } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

function describeValue(value: unknown): string {
  return inspect(value instanceof Error ? { name: value.name, message: value.message } : value, {
    breakLength: Infinity,
    customInspect: false,
  });
}

function fail(context: string, expected: string, actual: string): never {
  throw new Error(`${context}\n期望：${expected}\n实际：${actual}`);
}

function check(context: string, actual: unknown, expected: unknown): void {
  if (!isDeepStrictEqual(actual, expected)) {
    fail(context, describeValue(expected), describeValue(actual));
  }
}

async function collect<T>(context: string, jobs: readonly Module.EvidenceJob<T>[], limit: number) {
  try {
    return await collectEvidence(jobs, limit);
  } catch (reason) {
    fail(context, '整批返回每项查询的结算记录', `整批抛错或拒绝（${describeValue(reason)}）`);
  }
}

function deferred<T>() {
  return Promise.withResolvers<T>();
}

const fulfilled = <T>(value: T) => ({ status: 'fulfilled', value });
const rejected = (reason: unknown) => ({ status: 'rejected', reason });

test('拒绝非法并发上限，并且不启动任何查询', async () => {
  let started = 0;
  for (const limit of [0, -2, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    let rejected = false;
    try {
      await collectEvidence(
        [
          () => {
            started++;
            return '意外查询';
          },
        ],
        limit,
      );
    } catch {
      rejected = true;
    }
    check(`并发上限为 ${limit} 时是否拒绝`, rejected, true);
  }
  check('非法并发上限下启动的查询数', started, 0);
});

test('空列表返回空结果，重复提交的同一个查询各执行一次', async () => {
  check('空列表返回值', await collect('收集空查询列表', [], 2), []);
  let calls = 0;
  const query = () => ++calls;
  check(
    '同一查询函数提交两次后得到的记录',
    await collect('收集两次提交的同一查询', [query, query], 2),
    [fulfilled(1), fulfilled(2)],
  );
  check('重复提交后查询的运行次数', calls, 2);
});

test('同步抛错和异步拒绝都保留原原因，后续查询继续', async () => {
  const denied = new Error('无权限');
  const unavailable = new Error('暂不可用');
  const results = await collect(
    '收集包含同步抛错、异步拒绝和成功查询的批次',
    [
      () => {
        throw denied;
      },
      () => Promise.reject(unavailable),
      () => '第 2 版',
    ],
    1,
  );

  const failures = [
    { context: '同步抛错的第一项', reason: denied },
    { context: '异步拒绝的第二项', reason: unavailable },
  ];
  for (const [index, { context, reason }] of failures.entries()) {
    const result = results?.[index];
    if (result?.status !== 'rejected' || result.reason !== reason) {
      const actual =
        result?.status === 'rejected'
          ? `拒绝记录中的原因是 ${describeValue(result.reason)}，引用已改变`
          : describeValue(result);
      fail(context, `拒绝记录保留原错误对象 ${describeValue(reason)}`, actual);
    }
  }
  check('两种失败夹在成功查询之前时的完整批次记录', results, [
    rejected(denied),
    rejected(unavailable),
    fulfilled('第 2 版'),
  ]);
});

test('等待已启动的异步查询结算后才返回', async () => {
  for (const kind of ['Promise', 'thenable']) {
    const gate = deferred<string>();
    const pending: PromiseLike<string> =
      kind === 'Promise'
        ? gate.promise
        : {
            then(onFulfilled, onRejected) {
              return gate.promise.then(onFulfilled, onRejected);
            },
          };
    let returned = false;
    const done = collect(`收集返回 ${kind} 的查询`, [() => pending], 1).then((results) => {
      returned = true;
      return results;
    });
    void done.catch(() => {});
    await turn();
    const returnedEarly = returned;
    gate.resolve('高铁二等座');
    const results = await done;
    check(`${kind} 仍在等待时批次是否提前返回`, returnedEarly, false);
    check(`${kind} 完成后的批次记录`, results, [fulfilled('高铁二等座')]);
  }
});

test('在途查询用满并发上限，任一查询结束就补进下一项', async () => {
  for (const limit of [2, 3]) {
    const gates = Array.from({ length: 4 }, () => deferred<number>());
    const second = gates[1]!;
    void second.promise.catch(() => {});
    const started: number[] = [];
    const done = collect(
      `并发上限为 ${limit} 时收集四项查询`,
      gates.map(({ promise }, index) => () => {
        started.push(index);
        return promise;
      }),
      limit,
    );
    void done.catch(() => {});
    await turn();
    const initial = [...started];
    const outcome = limit === 2 ? '成功' : '拒绝';
    if (limit === 2) {
      second.resolve(1);
    } else {
      second.reject(new Error('第二项暂不可用'));
    }
    await turn();
    const refilled = [...started];
    for (const [index, gate] of gates.entries()) {
      gate.resolve(index);
    }
    await done;
    const expected = Array.from({ length: limit }, (_, index) => index);
    check(`上限为 ${limit}，任何查询结算前已启动的下标`, initial, expected);
    check(`上限为 ${limit}，只有第二项${outcome}时已启动的下标`, refilled, [...expected, limit]);
  }
});

test('查询乱序完成时按提交顺序返回结果', async () => {
  const first = deferred<string>();
  const second = deferred<string>();
  const completed: string[] = [];
  const read = async (promise: Promise<string>) => {
    const value = await promise;
    completed.push(value);
    return value;
  };
  const done = collect(
    '收集按不同顺序完成的查询',
    [() => read(first.promise), () => read(second.promise)],
    2,
  );
  void done.catch(() => {});
  second.resolve('finance');
  await turn();
  const early = [...completed];
  first.resolve('travel');
  const results = await done;
  check('先放行第二项时已经完成的查询', early, ['finance']);
  check('实际乱序完成时返回的批次次序', results, [fulfilled('travel'), fulfilled('finance')]);
});
