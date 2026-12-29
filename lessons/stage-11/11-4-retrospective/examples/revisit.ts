// region revisit
interface Trigger {
  decision: string;
  /** 看哪个数，超过多少就重新选 */
  metric: string;
  limit: number;
}

const triggers: Trigger[] = [
  { decision: '每个任务一条 SSE', metric: '一个窗口同时看几个任务', limit: 2 },
  { decision: '任务队列放在 PostgreSQL 里', metric: '高峰时每秒几个任务', limit: 200 },
  { decision: '发件箱由一个线程发送', metric: '最老的一条等了几秒', limit: 60 },
];

function toRevisit(measured: Record<string, number>): string[] {
  return triggers.map(({ decision, metric, limit }) => {
    const value = measured[metric];
    if (value === undefined) return `不知道，${decision}：没有量过「${metric}」`;
    return value > limit
      ? `重新选，${decision}：${metric}是 ${value}，超过 ${limit}`
      : `照旧，${decision}：${metric}是 ${value}`;
  });
}
// endregion revisit

console.log(toRevisit({ 一个窗口同时看几个任务: 5, 高峰时每秒几个任务: 12 }).join('\n'));
