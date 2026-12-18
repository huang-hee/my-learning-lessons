import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, types } from 'node:util';

import { test } from 'vitest';

import type { Evidence } from '../solution/src/evidence.ts';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { savedBytes, preservesResponses, runsWithoutRoot, omitsBuildInputs, summarizeScan } =
  (await import(join(target, 'src', 'index.ts'))) as typeof Module;
const { baseline, optimized } = JSON.parse(
  readFileSync(new URL('../solution/lab/evidence.example.json', import.meta.url), 'utf8'),
) as Evidence;

function describe(value: unknown): string {
  const detail: unknown = types.isNativeError(value)
    ? Object.getOwnPropertyDescriptor(value, 'message')?.value
    : value;
  return inspect(detail, { customInspect: false, depth: 1, breakLength: Infinity }).replaceAll(
    '\n',
    ' ',
  );
}

async function check(readActual: () => unknown, expected: unknown, problem: string): Promise<void> {
  let actual: unknown;
  try {
    actual = readActual();
    if (types.isPromise(actual)) {
      await actual;
      throw new Error('返回了 Promise，请直接返回结果');
    }
  } catch (error) {
    throw new Error(
      `${problem}。请检查函数是否能正常返回\n期望：${describe(expected)}\n实际：执行异常 ${describe(error)}`,
      { cause: error },
    );
  }

  if (!Object.is(actual, expected)) {
    throw new Error(`${problem}\n期望：${describe(expected)}\n实际：${describe(actual)}`);
  }
}

test('按同平台的实际字节数计算差值并保留负号', async () => {
  await check(
    () => savedBytes(baseline, optimized),
    baseline.sizeBytes - optimized.sizeBytes,
    '实际测量的镜像差值有误，请用基线字节数减去优化版字节数',
  );
  await check(
    () => savedBytes(optimized, baseline),
    optimized.sizeBytes - baseline.sizeBytes,
    '将较小镜像作为基线时，体积增加应显示为负节省量',
  );
  await check(
    () => savedBytes({ ...baseline, sizeBytes: 60 }, { ...optimized, sizeBytes: 41 }),
    19,
    '换成 60 B 和 41 B 后，请根据本次输入重新计算差值',
  );
  await check(
    () => savedBytes(baseline, { ...optimized, sizeBytes: baseline.sizeBytes }),
    0,
    '两份同平台镜像大小相同时，差值应为 0',
  );
});

test('平台不同或体积缺少有效字节时标为不可比较', async () => {
  await check(
    () => savedBytes(baseline, { ...optimized, platform: 'linux/s390x' }),
    null,
    '跨平台的样本被拿来作差，请先检查两组平台',
  );
  for (const sizeBytes of [0, -1, 0.5, Infinity, Number.NaN]) {
    await check(
      () => savedBytes({ ...baseline, sizeBytes }, optimized),
      null,
      `基线体积 ${sizeBytes} 缺少完整的正整数字节数，请先检查基线证据`,
    );
    await check(
      () => savedBytes(baseline, { ...optimized, sizeBytes }),
      null,
      `优化版体积 ${sizeBytes} 缺少完整的正整数字节数，请先检查优化版证据`,
    );
  }
});

test('对照成功响应和错误响应的状态码与响应体', async () => {
  await check(
    () => preservesResponses(baseline, optimized),
    true,
    '两组实测响应一致，请核对两个路由的状态码和完整响应体',
  );
  for (const path of ['policy', 'missing'] as const) {
    for (const response of [
      { ...optimized[path], status: 500 },
      { ...optimized[path], body: '{}' },
    ]) {
      await check(
        () => preservesResponses(baseline, { ...optimized, [path]: response }),
        false,
        `/${path} 的状态码或响应体变了，请同时比较两项`,
      );
    }
    const failed = { ...baseline, [path]: { status: 500, body: '{}' } };
    const status = baseline[path].status;
    await check(
      () => preservesResponses(failed, failed),
      false,
      `两组 /${path} 都返回了 500，请先确认基线返回 ${status}`,
    );
  }
});

test('用实际服务进程的有效 UID 判断是否以非 root 身份运行', async () => {
  await check(
    () => runsWithoutRoot({ ...baseline, configuredUser: '1000:1000' }),
    false,
    '配置声称非 root，但实际 UID 是 0，应按实际进程判定',
  );
  await check(
    () => runsWithoutRoot({ ...optimized, configuredUser: '' }),
    true,
    '实际 UID 是 1000，镜像没有设置默认用户也应按运行证据判定',
  );
  await check(
    () => runsWithoutRoot({ ...optimized, effectiveUid: 1001 }),
    true,
    '实际 UID 是 1001，请按有效正整数判定，1000 是本实验的配置值',
  );
  for (const effectiveUid of [-1, 0.5]) {
    await check(
      () => runsWithoutRoot({ ...optimized, effectiveUid }),
      false,
      `UID ${effectiveUid} 无效，请同时检查有效 UID 是否为整数且大于 0`,
    );
  }
});

test('用运行镜像中的文件探测判断构建输入是否已排除', async () => {
  await check(
    () => omitsBuildInputs(optimized),
    true,
    '未发现构建输入时，请把文件探针的结果记为已排除',
  );
  await check(
    () => omitsBuildInputs(baseline),
    false,
    '镜像仍带有构建输入，请用文件探针的观测值判断是否已排除',
  );
});

test('区分未执行漏洞匹配、漏洞库不可用与零匹配', async () => {
  await check(
    () => summarizeScan({ state: 'not-run' }),
    'not-run',
    '没执行漏洞匹配时，请保留未执行状态',
  );
  await check(
    () => summarizeScan({ state: 'database-unavailable' }),
    'database-unavailable',
    '漏洞库不可用时，请保留库不可用状态',
  );
  await check(
    () => summarizeScan({ state: 'matched', matches: [] }),
    'no-matches',
    '完成匹配但列表为空时，请记录零匹配',
  );
});

test('完成匹配且命中条目时报告有匹配', async () => {
  await check(
    () => summarizeScan({ state: 'matched', matches: ['教学样本 A'] }),
    'matches-found',
    '扫描已完成且列表有条目，请记录有匹配',
  );
});
