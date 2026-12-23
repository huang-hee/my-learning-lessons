// 内容下限的明细：基准课的分布，以及每节不达标的课差什么。Markdown 写到标准输出。
// 用法：node scripts/check-content/src/depth-report.ts > <报告文件>
import { fileURLToPath } from 'node:url';
import { loadCurriculum } from '@mll/curriculum/node';
import { depthKind, measureAllLessons, type LessonDepth } from './checks/lesson-depth.ts';
import type { LessonMetrics } from './lesson-metrics.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** 定下限用的基准课：第 0～2 阶段和 3.9 */
function isBaseline({ lesson }: LessonDepth): boolean {
  return ['0', '1', '2'].includes(lesson.stage) || lesson.id === '3.9';
}

const COLUMNS: [string, (metrics: LessonMetrics) => number][] = [
  ['正文汉字', (metrics) => metrics.bodyChars],
  ['原理汉字', (metrics) => metrics.principleChars],
  ['原理小节', (metrics) => metrics.principleSections],
  ['原理图', (metrics) => metrics.principleFigures],
  ['讲解例子', (metrics) => metrics.examples],
  ['步数', (metrics) => metrics.steps.length],
  ['常见错误', (metrics) => metrics.mistakes],
  ['自测题', (metrics) => metrics.quizzes],
];

function distribution(depths: readonly LessonDepth[]): string[] {
  return COLUMNS.map(([name, read]) => {
    const values = depths
      .flatMap(({ lesson, metrics }) =>
        metrics === undefined ? [] : [{ id: lesson.id, value: read(metrics) }],
      )
      .sort((a, b) => a.value - b.value);
    const lowest = values.filter((item) => item.value === values[0]?.value).map((item) => item.id);
    const median = values[Math.floor(values.length / 2)]?.value ?? 0;
    const where = lowest.length > 4 ? `${lowest.length} 节` : lowest.join('、');
    return `| ${name} | ${values[0]?.value ?? 0}（${where}） | ${median} | ${values.at(-1)?.value ?? 0} |`;
  });
}

const curriculum = loadCurriculum();
const depths = measureAllLessons(repoRoot, curriculum);
const order = new Map(curriculum.lessons.map((lesson, index) => [lesson.id, index]));
depths.sort((a, b) => order.get(a.lesson.id)! - order.get(b.lesson.id)!);

const lines: string[] = ['# 课文内容下限：分布和差距', ''];
for (const [title, kind] of [
  ['讲解课', 'lesson'],
  ['实战课', 'project'],
] as const) {
  const baseline = depths.filter((depth) => depthKind(depth.lesson) === kind && isBaseline(depth));
  lines.push(`## 基准分布：${title}（${baseline.length} 节）`, '');
  lines.push('| 指标 | 最小 | 中位数 | 最大 |', '| --- | --- | --- | --- |');
  lines.push(...distribution(baseline), '');
}

const failing = depths.filter((depth) => depth.findings.length > 0);
const stages = new Map<string, number>();
for (const { lesson } of failing) stages.set(lesson.stage, (stages.get(lesson.stage) ?? 0) + 1);
lines.push(`## 不达标的课：${failing.length} / ${depths.length} 节`, '');
lines.push('| 阶段 | 不达标 | 总数 |', '| --- | --- | --- |');
for (const stage of new Set(depths.map((depth) => depth.lesson.stage))) {
  const total = depths.filter((depth) => depth.lesson.stage === stage).length;
  lines.push(`| ${stage} | ${stages.get(stage) ?? 0} | ${total} |`);
}
lines.push('');
for (const { lesson, findings } of failing) {
  lines.push(`### ${lesson.id} ${lesson.title}`, '');
  for (const { location, message } of findings) {
    const at = /(?::(\d+)|\/assets\/([^/]+))$/.exec(location);
    const where = at === null ? '' : at[1] === undefined ? `（${at[2]}）` : `（第 ${at[1]} 行）`;
    lines.push(`- ${message}${where}`);
  }
  lines.push('');
}
console.log(lines.join('\n'));
