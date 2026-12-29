import { audit } from './record.ts';
import type { DrillEvent, DrillRecord, WindowStats } from './types.ts';

const percent = (rate: number | null) => (rate === null ? '—' : `${(rate * 100).toFixed(1)}%`);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;

function describeWindow(stats: WindowStats): string {
  const ttft = stats.ttftP95Ms === null ? '—' : `${Math.round(stats.ttftP95Ms)} ms`;
  const errors = `失败 ${stats.failures}（${percent(stats.errorRate)}）`;
  return `${stats.version}：${stats.requests} 个请求，${errors}，首字 P95 ${ttft}`;
}

function describe(event: DrillEvent): string {
  switch (event.kind) {
    case 'publish':
      return `把 ${event.percent}% 的会话交给 ${event.version}`;
    case 'window':
      return `${describeWindow(event.stats)} → ${event.verdict}`;
    case 'fault':
      return `给 ${event.version} 注入故障 ${event.fault}`;
    case 'rollback':
      return `从 ${event.from} 切回 ${event.to}：${event.reason}`;
    case 'recover':
      return '连续达标，确认恢复';
    case 'close':
      return `结束，留下 ${event.actions.length} 项改进`;
  }
}

/** 只用记录里的数据写报告：别人拿到 JSON，能得到一样的结果 */
export function renderReport(record: DrillRecord): string {
  const { events, policy } = record;
  const start = events[0]?.at ?? 0;
  const at = (kind: DrillEvent['kind']) => events.find((event) => event.kind === kind)?.at;
  const span = (from?: number, to?: number) =>
    from === undefined || to === undefined ? '没有记录' : seconds(to - from);
  const candidateWindows = events.flatMap((event) =>
    event.kind === 'window' && event.stats.version === record.candidate ? [event.stats] : [],
  );
  const failures = candidateWindows.reduce((sum, stats) => sum + stats.failures, 0);
  const requests = candidateWindows.reduce((sum, stats) => sum + stats.requests, 0);
  const actions = events.flatMap((event) => (event.kind === 'close' ? event.actions : []));
  const problems = audit(record);

  return [
    `# 上线演练 ${record.id}`,
    '',
    `- 负责人：${record.owner}`,
    `- 发布：${record.stable} → ${record.candidate}，开始于 ${start === 0 ? '没有记录' : new Date(start).toISOString()}`,
    `- 超标：失败率高于 ${percent(policy.maxErrorRate)}，或首字 P95 高于 ${policy.maxTtftP95Ms} ms；连续 ${policy.breachWindows} 个窗口回滚`,
    '',
    '## 时间线',
    '',
    ...events.map((event) => `- +${seconds(event.at - start)} ${describe(event)}`),
    '',
    '## 影响',
    '',
    `- 从故障开始到切回旧版本：${span(at('fault'), at('rollback'))}`,
    `- 从故障开始到确认恢复：${span(at('fault'), at('recover'))}`,
    `- ${record.candidate} 的窗口里共 ${requests} 个请求，失败 ${failures} 个`,
    '',
    '## 改进',
    '',
    ...actions.map(({ what, owner, doneWhen }) => `- ${what}（${owner}）。完成标准：${doneWhen}`),
    '',
    '## 审计',
    '',
    ...(problems.length === 0 ? ['- 证据齐全'] : problems.map((problem) => `- ${problem}`)),
    '',
  ].join('\n');
}
