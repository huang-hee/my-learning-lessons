import type { Conflict, Evidence, Scenario, Scope, ValueEstimate } from './forms.ts';

/** 每周能省的小时数，按可省比例的下限和上限各算一次 */
export function savedHours(value: ValueEstimate<string>): { low: number; high: number } {
  const total = (value.weekly.count * value.minutes.each) / 60;
  return { low: total * value.saveable.low, high: total * value.saveable.high };
}

function section(title: string, lines: readonly string[]): string {
  return [`## ${title}`, '', ...(lines.length === 0 ? ['（还没有填）'] : lines), ''].join('\n');
}

export function renderEvidence(
  evidence: readonly Evidence<string>[],
  conflicts: readonly Conflict<string>[],
): string {
  return [
    '# 访谈证据与待核对事项\n',
    section(
      '证据',
      evidence.map(
        (row) => `- ${row.id}｜${row.source}｜${row.kind}｜「${row.quote}」→ ${row.shows}`,
      ),
    ),
    section(
      '互相矛盾的说法',
      conflicts.map((row) => {
        const settled = row.settledBy;
        const number = settled ? `（${settled.metric} ${settled.count}/${settled.of}）` : '';
        return `- ${row.topic}｜${row.sides.join(' 对 ')}｜${row.status}${number}｜${row.finding}｜${row.owner}，${row.due}`;
      }),
    ),
  ].join('\n');
}

function describeValue(value: Scenario<string, string, string>['value']): string {
  if ('unknown' in value) return `算不出来：${value.unknown}`;
  const { low, high } = savedHours(value);
  const share = `${Math.round(value.saveable.low * 100)}%～${Math.round(value.saveable.high * 100)}%`;
  return `每周 ${value.weekly.count} 件 × ${value.minutes.each} 分钟 × ${share} = ${low.toFixed(1)}～${high.toFixed(1)} 小时`;
}

export function renderAssessment(scenarios: readonly Scenario<string, string, string>[]): string {
  return [
    '# 场景评估表\n',
    ...scenarios.map((row) =>
      section(`${row.id} ${row.name}：${row.decision}`, [
        `- 使用和确认：${row.user}`,
        `- 读取：${row.reads.join('、')}；直接写入：${row.writes.join('、') || '不写'}`,
        `- 价值：${describeValue(row.value)}`,
        `- 难度：${row.difficulty.level}，${row.difficulty.because}`,
        `- 理由：${row.reason}（${row.evidence.join('、')}）`,
        `- 下一步：${row.next.owner}，${row.next.due} 前，${row.next.action}`,
      ]),
    ),
    ...(scenarios.length === 0 ? ['（还没有填）\n'] : []),
  ].join('\n');
}

export function renderScope(scope: Scope): string {
  return [
    '# 范围说明\n',
    section('目标', scope.goal === '' ? [] : [scope.goal]),
    section(
      '做什么',
      scope.includes.map((row) => `- ${row.id}（${row.scenario}）${row.item}`),
    ),
    section(
      '不做什么',
      scope.excludes.map(
        (row) => `- ${row.scenario ? `（${row.scenario}）` : ''}${row.item}。原因：${row.reason}`,
      ),
    ),
    section(
      '假设',
      scope.assumptions.map((row) => `- ${row.item}。不成立时：${row.ifWrong}`),
    ),
    section(
      '要客户提供的',
      scope.needs.map(
        (row) => `- ${row.item}｜${row.owner}｜${row.due}${row.late ? `。晚了：${row.late}` : ''}`,
      ),
    ),
    section(
      '验收标准',
      scope.acceptance.map(
        (row) =>
          `- ${row.id}（对应 ${row.covers}）${row.sample}，至少 ${row.pass.atLeast}/${row.pass.outOf} 件通过｜${row.signer}｜${row.due}`,
      ),
    ),
    section(
      '变更',
      scope.changes.map(
        (row) => `- ${row.ask}：${row.answer}。代价：${row.cost}｜${row.decider}｜${row.due}`,
      ),
    ),
    section(
      '双方负责人',
      scope.owners.client === ''
        ? []
        : [`- 客户：${scope.owners.client}`, `- 交付：${scope.owners.delivery}`],
    ),
  ].join('\n');
}
