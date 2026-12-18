import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';
import type { PilotDecision, PilotSample, Replay, RunEvent } from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { inspectReplay, evaluatePilot } = (await import(
  join(target, 'src', 'index.ts')
)) as typeof Module;

function check<T>(context: string, expected: T, read: () => T): void {
  const format = (value: unknown) =>
    inspect(value, { compact: true, breakLength: Infinity, customInspect: false });
  let actual: T;
  try {
    actual = read();
  } catch {
    throw new Error(`${context}\n期望：${format(expected)}\n实际：函数抛出异常`);
  }
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${context}\n期望：${format(expected)}\n实际：${format(actual)}`);
  }
}

const delta = (seq: number, text: string, runId = 'current'): RunEvent => ({
  runId,
  seq,
  kind: 'delta',
  text,
});
const completed = (seq: number, runId = 'current'): RunEvent => ({
  runId,
  seq,
  kind: 'completed',
});
const verified: PilotSample = { inScope: true, outcome: 'verified', unauthorizedExposure: false };
const manual: PilotSample = { ...verified, outcome: 'manual' };
const incorrect: PilotSample = { ...verified, outcome: 'incorrect' };
const outside: PilotSample = { ...verified, inScope: false };

function replayFields({ cursor, text, status }: Replay): Replay {
  return { cursor, text, status };
}

function pilotFields({ included, verified, decision }: PilotDecision): PilotDecision {
  return { included, verified, decision };
}

test('第 1 步：忽略其他任务的增量和结束事件', () => {
  check('接收前一条任务晚到的增量和结束事件', [1, '差旅', 'incomplete'], () => {
    const result = inspectReplay('current', [
      delta(1, '差旅'),
      delta(2, '财务', 'old'),
      completed(3, 'old'),
    ]);
    return [result.cursor, result.text, result.status];
  });
});

test('第 1 步：重放重复事件时文本只追加一次', () => {
  check(
    '续传时序号 1 被重放，随后收到序号 2',
    '住宿 650 元',
    () =>
      inspectReplay('current', [
        delta(1, '住宿 '),
        delta(1, '住宿 '),
        delta(2, '650 元'),
        completed(3),
      ]).text,
  );
});

test('第 1 步：遇到序号缺口时只确认连续前缀', () => {
  check('序号 2 缺失，序号 3 的文本与序号 4 的结束事件已经到达', [1, '每晚', 'incomplete'], () => {
    const result = inspectReplay('current', [delta(1, '每晚'), delta(3, '元'), completed(4)]);
    return [result.cursor, result.text, result.status];
  });
});

test('第 1 步：收到连续的结束事件才标记完成', () => {
  check('分别查看传输中断和收到结束事件后的记录', ['incomplete', 'complete', 3, '先后'], () => {
    const events = [delta(1, '先'), delta(2, '后')];
    const before = inspectReplay('current', events);
    const after = inspectReplay('current', [...events, completed(3), delta(4, '越过终点')]);
    return [before.status, after.status, after.cursor, after.text];
  });

  const events = [
    delta(1, '每晚'),
    delta(1, '另一个任务', 'other'),
    delta(2, '650'),
    completed(4),
    delta(2, '650'),
    completed(4),
  ];
  const filled = [...events, delta(3, ' 元')];
  check(
    '只在收到序号 3 补齐缺口后，才消费已收到的结束事件 4',
    [
      { cursor: 2, text: '每晚650', status: 'incomplete' },
      { cursor: 4, text: '每晚650 元', status: 'complete' },
    ],
    () => [
      replayFields(inspectReplay('current', events)),
      replayFields(inspectReplay('current', filled)),
    ],
  );
  const other = { cursor: 1, text: '另一个任务', status: 'incomplete' };
  check('补齐当前任务的缺口后，另一个任务的前缀不变', [other, other], () => [
    replayFields(inspectReplay('other', events)),
    replayFields(inspectReplay('other', filled)),
  ]);
});

test('第 2 步：只把预先定为范围内的工单计入分母', () => {
  check(
    '记录包含两张范围内工单和一张范围外工单',
    2,
    () => evaluatePilot([verified, manual, outside]).included,
  );
});

test('第 2 步：只把范围内且复核达标的工单计入分子', () => {
  check(
    '记录包含范围内达标、转人工、复核错误及范围外达标工单',
    1,
    () => evaluatePilot([verified, manual, incorrect, outside]).verified,
  );
});

test('第 2 步：任一未授权披露都立即暂停试点', () => {
  const exposure = { ...manual, unauthorizedExposure: true };
  check(
    '十张范围内工单全部达标，范围外记录确认一次未授权披露',
    { included: 10, verified: 10, decision: 'pause' },
    () =>
      pilotFields(
        evaluatePilot([
          ...Array<PilotSample>(10).fill(verified),
          { ...outside, unauthorizedExposure: true },
        ]),
      ),
  );
  check(
    '十张范围内工单有八张达标，其中一张转人工的工单确认披露',
    { included: 10, verified: 8, decision: 'pause' },
    () => pilotFields(evaluatePilot([...Array<PilotSample>(8).fill(verified), manual, exposure])),
  );
  check(
    '仅一张范围内工单且未达标，确认披露仍要暂停',
    { included: 1, verified: 0, decision: 'pause' },
    () => pilotFields(evaluatePilot([exposure])),
  );
  check(
    '只有范围外工单确认披露，仍要暂停且两项计数为零',
    { included: 0, verified: 0, decision: 'pause' },
    () => pilotFields(evaluatePilot([{ ...outside, unauthorizedExposure: true }])),
  );
});

test('第 2 步：达到最少样本和达标比例后才允许扩围', () => {
  const samples = (passed: number, total: number) => [
    ...Array<PilotSample>(passed).fill(verified),
    ...Array<PilotSample>(total - passed).fill(manual),
  ];
  check(
    '对比空样本、小样本和 80% 附近的样本，39/49 仍低于门槛',
    ['hold', 'hold', 'hold', 'hold', 'expand', 'expand'],
    () =>
      [
        [0, 0],
        [7, 7],
        [6, 8],
        [39, 49],
        [7, 8],
        [8, 10],
      ].map(([passed, total]) => {
        return evaluatePilot(samples(passed!, total!)).decision;
      }),
  );
});
