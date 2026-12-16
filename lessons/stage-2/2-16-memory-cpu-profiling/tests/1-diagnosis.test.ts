import { test } from 'vitest';
import type * as DiagnosisModule from '../solution/src/diagnosis.ts';
import { checkAll, targetFile } from './support.ts';

const { diagnosis } = (await import(targetFile('diagnosis.ts'))) as typeof DiagnosisModule;

const norm = (value: unknown) =>
  typeof value === 'string' ? value.trim().replace(/\(\)$/, '') : '';

test('诊断：两处泄漏各填对了增长的构造函数和挂住它的名字，CPU 热点填对了函数', () => {
  const problems: string[] = [];
  const leaks = Array.isArray(diagnosis.leaks) ? diagnosis.leaks : [];
  const cache = leaks.find((leak) => norm(leak.className) === 'RenderedMessage');
  const listener = leaks.find((leak) => norm(leak.className) === 'TurnState');
  const named = leaks.map((leak) => norm(leak.className)).filter((name) => name !== '');
  if (cache === undefined) {
    problems.push(
      `第一处泄漏还没找到：堆快照对比里随请求一直增长的构造函数（现在填的：${named.join('、') || '没有'}）`,
    );
  } else if (norm(cache.retainedBy) !== 'renderCache') {
    problems.push(
      `RenderedMessage 的保留路径往上，第一个在代码里能找到的名字不是「${norm(cache.retainedBy) || '（空）'}」：看 Retainers 里的「… in system / Context」那一行`,
    );
  }
  if (listener === undefined) {
    problems.push('第二处泄漏还没找到：除了渲染结果，还有一种对象在对比里一直增长');
  } else if (!['onChange', 'settings'].includes(norm(listener.retainedBy))) {
    problems.push(
      `TurnState 的保留路径往上，第一个在代码里能找到的名字不是「${norm(listener.retainedBy) || '（空）'}」：看 Retainers 里的「context in …()」那一行`,
    );
  }
  if (norm(diagnosis.hotspot?.selfTime) !== 'countTokens') {
    problems.push(
      `自身耗时最多的函数不是「${norm(diagnosis.hotspot?.selfTime) || '（空）'}」：看 Bottom-up 按 Self time 排序的第一行`,
    );
  }
  if (norm(diagnosis.hotspot?.caller) !== 'fitToContext') {
    problems.push(
      `要改写的调用者不是「${norm(diagnosis.hotspot?.caller) || '（空）'}」：在火焰图里看热点函数上面一层是谁`,
    );
  }
  checkAll(problems, 'diagnosis.ts 里两处泄漏和 CPU 热点都填对了');
});
