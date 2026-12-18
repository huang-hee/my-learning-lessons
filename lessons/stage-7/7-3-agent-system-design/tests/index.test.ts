import { join } from 'node:path';
import { inspect, isDeepStrictEqual, types } from 'node:util';
import { test } from 'vitest';
import { citations, documents, request, traces } from '../solution/src/fixtures.ts';
import type { Citation, Document } from '../solution/src/contract.ts';
import type * as Module from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;
const citation = citations[2]!;
const current = documents[1]!;

function display(value: unknown): string {
  return inspect(value, { breakLength: Infinity, customInspect: false });
}

function checkCall<Args extends unknown[], Result>(
  name: string,
  run: (...args: Args) => Result,
): (...args: Args) => Result {
  return (...args) => {
    let result: Result;
    try {
      result = run(...args);
    } catch (error) {
      const detail = error instanceof Error ? error.message || error.name : display(error);
      throw new Error(`${name} 执行时抛出异常\n期望：按函数约定返回结果\n实际：${detail}`, {
        cause: error,
      });
    }
    if (types.isPromise(result)) {
      void result.catch(() => undefined);
      throw new Error(`${name} 应同步给出结果\n期望：直接返回计算结果\n实际：返回了 Promise`);
    }
    return result;
  };
}

const prepareDraft = checkCall('prepareDraft', learner.prepareDraft);
const summarize = checkCall('summarize', learner.summarize);
const costMicroyuan = checkCall('costMicroyuan', learner.costMicroyuan);

function check(actual: unknown, expected: unknown, hint: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${hint}\n期望：${display(expected)}\n实际：${display(actual)}`);
  }
}

function cite(document: Document, quote: string): Citation {
  const { kbId, docId, version, text } = document;
  const position = text.indexOf(quote);
  if (position < 0) throw new Error('试题引用在原文中不存在');
  const start = [...text.slice(0, position)].length;
  return { kbId, docId, version, start, end: start + [...quote].length, quote };
}

test('无权和版本不存在的请求都不返回引用', () => {
  check(
    prepareDraft({ ...request, allowedKbIds: ['finance'] }, documents, citations),
    { status: 'handoff', reason: 'unavailable' },
    '先检查当前账号能否读取 travel',
  );
  check(
    prepareDraft({ ...request, version: 9 }, documents, citations),
    { status: 'handoff', reason: 'unavailable' },
    '锁定版本不存在时转人工',
  );
});

test('例外请求交给人工确认', () => {
  check(
    prepareDraft({ ...request, exception: true }, documents, citations),
    { status: 'handoff', reason: 'exception' },
    '普通住宿标准没有给出例外条款',
  );
});

test('草稿只用指定库、文档和版本的证据', () => {
  const other = { ...current, kbId: 'finance', text: current.text.replace('650', '300') };
  const otherDoc = { ...current, docId: 'older-policy', text: current.text.replace('650', '310') };
  const scope = { ...request, allowedKbIds: ['travel', 'finance'] };
  const mixed = [
    cite(other, '住宿每晚最高报销 300 元。'),
    cite(otherDoc, '住宿每晚最高报销 310 元。'),
    ...citations,
  ];
  check(
    prepareDraft(scope, [other, otherDoc, ...documents], mixed),
    { status: 'draft', limitYuan: 650, citation },
    '筛选跨库同名、同库不同文档及历史版本',
  );
  const foreignCopy = { ...citation, kbId: other.kbId };
  const otherDocCopy = { ...citation, docId: otherDoc.docId };
  const historicalCopy = { ...citation, version: 1 };
  for (const outsideScope of [foreignCopy, otherDocCopy, historicalCopy]) {
    check(
      prepareDraft(scope, documents, [outsideScope]),
      { status: 'handoff', reason: 'no_evidence' },
      '引文的字面内容相同也要检查原来的库、文档和版本',
    );
  }
  check(
    prepareDraft({ ...request, version: 1 }, documents, citations),
    { status: 'draft', limitYuan: 500, citation: citations[1] },
    '明确请求 v1 时回读 v1',
  );
});

test('坐标、摘录和条款含义均可核验', () => {
  const irrelevant = cite(current, '出差结束后 15 个自然日内提交报销。');
  const altered = { ...citation, quote: citation.quote.replace('650', '999') };
  const invalid = [irrelevant, altered, { ...citation, start: citation.start + 0.5 }];
  check(
    prepareDraft(request, documents, invalid),
    { status: 'handoff', reason: 'no_evidence' },
    '过滤真实但无关的期限、篡改的金额和小数坐标',
  );
  check(
    prepareDraft(request, documents, [...invalid, citation]),
    { status: 'draft', limitYuan: 650, citation },
    '过滤坏证据后还应使用能按码点回读的住宿条款',
  );
  const shortDoc = { ...current, text: `🧳${citation.quote}` };
  const lastSentence = cite(shortDoc, citation.quote);
  check(
    prepareDraft(request, [shortDoc], [lastSentence]),
    { status: 'draft', limitYuan: 650, citation: lastSentence },
    '半开区间终点可以等于原文码点数',
  );
  check(
    prepareDraft(request, [shortDoc], [{ ...lastSentence, end: lastSentence.end + 1 }]),
    { status: 'handoff', reason: 'no_evidence' },
    '切片虽然能读回原句，区间终点超过原文码点数时也要丢弃',
  );
  check(
    prepareDraft(request, [shortDoc], [{ ...lastSentence, start: 1 - lastSentence.end }]),
    { status: 'handoff', reason: 'no_evidence' },
    '切片虽然接受从末尾倒数，引用区间的起点不能为负数',
  );
});

test('有效证据冲突交给人工，重复引用仍可出草稿', () => {
  const second = '住宿每晚最高报销 710 元。';
  const amended = { ...current, text: `${current.text}\n${second}` };
  check(
    prepareDraft(request, [amended], [citation, cite(amended, second)]),
    { status: 'handoff', reason: 'conflict' },
    '核对全部有效引文中的金额是否一致',
  );
  check(
    prepareDraft(request, documents, [citation, { ...citation }]),
    { status: 'draft', limitYuan: 650, citation },
    '重复的相同金额可以生成草稿',
  );
});

test('先按请求计算三种延迟，再取最近秩 p95', () => {
  const example = [
    { intakeMs: 20, singleMs: 15, policyMs: 500, exceptionMs: 8, finishMs: 10 },
    { intakeMs: 10, singleMs: 90, policyMs: 4, exceptionMs: 520, finishMs: 12 },
  ];
  const routes = ['single', 'serial', 'parallel'] as const;
  check(
    routes.map((route) => summarize(example, route, 1000).rawP95Ms),
    [112, 546, 542],
    '双分支要在同一条请求内计算，两条样本取第 2 名',
  );
  check(summarize(traces, 'parallel', 2600).rawP95Ms, 2500, '对 40 条完整路径取第 38 名');
});

test('超时仍计入回复分布和分母，刚好截止算按时', () => {
  check(
    summarize(traces, 'serial', 2600),
    { rawP95Ms: 2900, replyP95Ms: 2600, completeByDeadline: 36, total: 40 },
    '超时请求在截止点收到兜底，保留超时样本',
  );
  check(summarize(traces, 'parallel', 2500).completeByDeadline, 38, '刚好完成于截止点也属于按时');
  check(
    summarize([], 'single', 2600),
    { rawP95Ms: null, replyP95Ms: null, completeByDeadline: 0, total: 0 },
    '空样本没有 p95',
  );
  const zero = { intakeMs: 0, singleMs: 0, policyMs: 0, exceptionMs: 0, finishMs: 0 };
  check(
    summarize([zero], 'single', 0),
    { rawP95Ms: 0, replyP95Ms: 0, completeByDeadline: 1, total: 1 },
    '全零时长是非空样本，完整路径和回复的 p95 都是 0',
  );
});

test('模型成本按所有调用的输入和输出分别计价', () => {
  const calls = [
    { inputTokens: 11, outputTokens: 5 },
    { inputTokens: 4, outputTokens: 2 },
    { inputTokens: 1, outputTokens: 3 },
  ];
  check(costMicroyuan(calls, 3, 7), 118, '汇总调用也占用输入和输出额度');
  check(costMicroyuan([], 3, 7), 0, '没有启动任何模型调用时模型成本为零');
});
