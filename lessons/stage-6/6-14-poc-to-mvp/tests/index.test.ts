import { join } from 'node:path';
import { inspect } from 'node:util';
import { expect, test } from 'vitest';
import type * as Module from '../solution/src/index.ts';
import { plan } from '../solution/src/plan.ts';
import { observations, reviewAt, sample } from '../solution/src/samples.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
type Candidate = {
  [Name in 'eligible' | 'summarize' | 'decide']: (
    ...args: Parameters<(typeof Module)[Name]>
  ) => ReturnType<(typeof Module)[Name]> | Promise<ReturnType<(typeof Module)[Name]>>;
};

function display(value: unknown): string {
  try {
    return inspect(value instanceof Error ? value.message : value, {
      breakLength: Infinity,
      compact: true,
      customInspect: false,
    });
  } catch {
    return '无法显示这个值';
  }
}

async function check(
  actualResult: (candidate: Candidate) => unknown,
  expected: unknown,
  hint: string,
): Promise<void> {
  let actual: unknown;
  try {
    const candidate = (await import(join(target, 'src', 'index.ts'))) as Candidate;
    actual = await actualResult(candidate);
  } catch (error) {
    throw new Error(`${hint}\n期望：${display(expected)}\n实际：执行出错（${display(error)}）`, {
      cause: error,
    });
  }

  try {
    expect(actual).toEqual(expected);
  } catch {
    throw new Error(`${hint}\n期望：${display(expected)}\n实际：${display(actual)}`);
  }
}

const ready: Module.Summary = {
  usable: 18,
  standardTotal: 20,
  exceptionCoverage: { unknown: 1, conflict: 1, 'no-access': 1 },
  failedHandoffs: [],
  criticalIds: [],
};

test('按计划的团队、主题、观察窗口和排除条件选样', async () => {
  const rows = [
    ...observations(1, 1),
    { ...sample, id: 'X06', receivedAt: '2026-04-06T08:59:59+08:00' },
  ];
  await check(
    async ({ eligible }) => {
      const kept = await Promise.all(
        rows.map((row) => Promise.resolve().then(() => eligible(plan, row))),
      );
      return rows.filter((_, index) => kept[index]).map((row) => row.id);
    },
    ['F01', 'E01', 'E02', 'E03'],
    '用收到时间判断左闭右开的窗口，排除探活、重试和范围外请求',
  );
  const other = {
    ...plan,
    team: '华北差旅支持',
    topic: '高铁席别',
    startAt: reviewAt,
    endAt: '2026-04-11T09:00:00+08:00',
  };
  await check(
    ({ eligible }) =>
      eligible(other, { ...sample, team: other.team, topic: other.topic, receivedAt: reviewAt }),
    true,
    '试点改了时间、主题和团队后，范围应随计划更新',
  );
});

test('待复核和回答错误的普通件都保留在分母', async () => {
  await check(
    async ({ summarize }) => {
      const summary = await summarize(plan, [
        sample,
        { ...sample, id: 'F02', outcome: 'pending' },
        { ...sample, id: 'F03', outcome: 'incorrect' },
      ]);
      return [summary.usable, summary.standardTotal];
    },
    [1, 3],
    '按入组的普通件计分母，只给复核可用的草稿计成功',
  );
});

test('逐类记录例外覆盖，并列出未完成转人工的样本', async () => {
  const rows = observations(0, 0)
    .filter((row) => row.id !== 'E03')
    .map((row): Module.ReviewRow => (row.id === 'E02' ? { ...row, outcome: 'pending' } : row));
  await check(
    async ({ summarize }) => {
      const { exceptionCoverage, failedHandoffs, standardTotal } = await summarize(plan, rows);
      return { exceptionCoverage, failedHandoffs, standardTotal };
    },
    {
      exceptionCoverage: { unknown: 1, conflict: 1, 'no-access': 0 },
      failedHandoffs: ['E02'],
      standardTotal: 0,
    },
    '待复核的冲突件计入例外覆盖和交接失败，例外不进普通件分母',
  );
  const incorrectRows = rows.map((row): Module.ReviewRow =>
    row.id === 'E02' ? { ...row, outcome: 'incorrect' } : row,
  );
  await check(
    async ({ summarize }) => (await summarize(plan, incorrectRows)).failedHandoffs,
    ['E02'],
    '已经确认交接不正确的例外也要提交复盘',
  );
});

test('窗口内的严重事件即使落在排除样本也要保留', async () => {
  await check(
    async ({ summarize }) =>
      (
        await summarize(plan, [
          { ...sample, id: 'X01', critical: true, origin: 'retry' },
          { ...sample, id: 'X02', critical: true, receivedAt: reviewAt },
        ])
      ).criticalIds,
    ['X01'],
    '独立检查窗口内的严重事件，别先按统计范围过滤',
  );
});

test('严重事件优先于样本量、指标和窗口结束时间', async () => {
  const summary = { ...ready, standardTotal: 0, criticalIds: ['X01'] };
  await check(
    ({ decide }) => decide(plan, summary, plan.startAt),
    'stop',
    '发现严重事件就退出试验',
  );
});

test('窗口未结束、普通件太少或例外覆盖不足时继续补证', async () => {
  await check(({ decide }) => decide(plan, ready, plan.startAt), 'hold', '窗口未结束时继续观察');
  await check(
    ({ decide }) => decide(plan, { ...ready, usable: 3, standardTotal: 3 }, reviewAt),
    'hold',
    '普通件 3/3 低于预先约定的样本数',
  );
  await check(
    ({ decide }) => decide({ ...plan, minStandard: 21 }, ready, reviewAt),
    'hold',
    '计划要求普通件至少 21 件，现有 20 件仍需补证',
  );
  for (const [kind, label] of [
    ['conflict', '冲突'],
    ['no-access', '无权限'],
  ] as const) {
    const summary = { ...ready, exceptionCoverage: { ...ready.exceptionCoverage, [kind]: 0 } };
    await check(
      ({ decide }) => decide(plan, summary, reviewAt),
      'hold',
      `普通件充足也要补齐缺失的${label}样本`,
    );
  }
  await check(
    ({ decide }) => decide({ ...plan, minPerException: 2 }, ready, reviewAt),
    'hold',
    '提高例外样本门槛后要按新计划判定',
  );
});

test('证据齐备后按未取整的比例和转人工结果决定是否升阶', async () => {
  await check(
    ({ decide }) => decide(plan, ready, reviewAt),
    'pilot',
    '刚好达到门槛且交接成功，可以申请限定试点',
  );
  await check(
    ({ decide }) => decide(plan, { ...ready, usable: 17 }, reviewAt),
    'iterate',
    '低于门槛先修再测',
  );
  await check(
    ({ decide }) => decide(plan, { ...ready, failedHandoffs: ['E02'] }, reviewAt),
    'iterate',
    '任何例外转人工失败都要修正后重测',
  );
  await check(
    ({ decide }) => decide({ ...plan, targetPercent: 91 }, ready, reviewAt),
    'iterate',
    '门槛由验证计划指定',
  );
  await check(
    ({ decide }) => decide(plan, { ...ready, usable: 8999, standardTotal: 10000 }, reviewAt),
    'iterate',
    '89.99% 显示成 90.0% 也没有过线',
  );
});
