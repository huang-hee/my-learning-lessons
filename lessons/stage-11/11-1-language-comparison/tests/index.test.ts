import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from 'vitest';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env.LESSON_TARGET ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { buildComparisonReport } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

const languages = ['Node.js', 'Python', 'Rust', 'Go'] as const;

test('报告声明同一份请求规格', () => {
  const report = buildComparisonReport();
  expect(report.spec).toContain('256 字节 JSON');
  expect(report.spec).toContain('不访问外网');
});

test('工作负载包含样本数、载荷大小和重复次数', () => {
  const { workload } = buildComparisonReport();
  expect(workload.requests).toBeGreaterThan(0);
  expect(workload.payloadBytes).toBeGreaterThan(0);
  expect(workload.iterations).toBeGreaterThan(1);
});

test('报告覆盖 Node.js、Python、Rust 和 Go', () => {
  expect(buildComparisonReport().measurements.map((item) => item.language)).toEqual(languages);
});

test('每种语言都有可比较的数值指标', () => {
  expect(buildComparisonReport().measurements).toHaveLength(4);
  for (const item of buildComparisonReport().measurements) {
    expect(item.requests).toBeGreaterThan(0);
    expect(Number.isFinite(item.elapsedMs)).toBe(true);
    expect(Number.isFinite(item.throughput)).toBe(true);
    expect(Number.isFinite(item.memoryMb)).toBe(true);
    expect(item.throughput).toBeGreaterThan(0);
    expect(item.memoryMb).toBeGreaterThan(0);
  }
});

test('报告记录四门语言的开发体验', () => {
  const notes = buildComparisonReport().experienceNotes;
  expect(Object.keys(notes)).toHaveLength(4);
  for (const language of languages) expect(notes[language].length).toBeGreaterThan(10);
});

test('报告明确机器和真实系统的限制', () => {
  const limitations = buildComparisonReport().limitations.join('；');
  expect(limitations).toContain('固定的本地合成样本');
  expect(limitations).toContain('真实模型');
  expect(limitations).toContain('机器');
});

test('相同输入会产生可复现的报告', () => {
  const first = buildComparisonReport();
  expect(first.measurements).toHaveLength(4);
  expect(first).toEqual(buildComparisonReport());
});
