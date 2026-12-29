import { passChance } from './chance.ts';
import type { CriticalRule, Decision, ExceptionRule, Exits, Plan, RerunRule } from './forms.ts';

export const decisionText: Record<Decision, string> = {
  stop: '暂停，恢复原来的人工办法',
  hold: '证据不足，继续补',
  iterate: '修正后重测',
  pilot: '可以申请限定范围的试点',
};

const contactText: Record<ExceptionRule['contact'], string> = {
  phone: '打电话联系',
  message: '发消息联系',
  none: '不用联系对方',
};
const firstText: Record<CriticalRule['first'], string> = {
  'close-entry': '关掉入口',
  'hold-meeting': '开会评估',
  'log-only': '先记录下来',
};
const whenText: Record<RerunRule['when'], string> = {
  model: '换模型或模型版本',
  prompt: '改提示词',
  answer: '标准答案有变',
};
const scopeText: Record<RerunRule['scope'], string> = {
  all: '全部样本',
  failed: '上次没过的样本',
  affected: '受影响的样本',
};

/** 四种决定里另外约定的条件 */
function condition(key: Decision, { hold, iterate }: Exits): string {
  if (key === 'hold') return hold.keepsTarget ? '。件数和门槛不变' : '。件数和门槛会改';
  if (key !== 'iterate') return '';
  const { limit } = iterate;
  return limit.until !== undefined
    ? `。到 ${limit.until} 还没过线就不再继续`
    : `。最多改 ${limit.maxRounds} 轮，还没过线就不再继续`;
}

/** 把带时区的时间写成「2026-07-20 09:00」，按写在里面的时区，不换算 */
const short = (at: string) => at.slice(0, 16).replace('T', ' ');

/** 件数定下来以后，不行的产品混过去、好产品被打回的机会各有多大 */
function chances({ minStandard, targetPercent }: Plan): string[] {
  if (minStandard <= 0) return [];
  const percent = (chance: number) => `${(100 * chance).toFixed(1)}%`;
  const passed = percent(passChance(0.8, minStandard, targetPercent));
  const blocked = percent(1 - passChance(0.95, minStandard, targetPercent));
  return [`- 真实只有八成可用时，过线的机会 ${passed}；真实有九成五时，被打回的机会 ${blocked}`];
}

/** kindText 是每类例外写给业务方看的说明 */
export function renderPlan(name: string, plan: Plan, kindText: Record<string, string>): string {
  const { critical, baseline, reviewers, pilot } = plan;
  return [
    `# ${name}验证计划`,
    '',
    '## 这一轮决定什么',
    '',
    plan.question || '（还没有填）',
    '',
    `一件算可用：${plan.usableWhen || '（还没有填）'}`,
    '',
    '## 收哪些样本',
    '',
    `- 团队「${plan.team}」，主题「${plan.topic}」`,
    `- ${short(plan.startAt)}（含）到 ${short(plan.endAt)}（不含），${short(plan.reviewAt)} 复盘`,
    '- 按收到的时间算。同一件事重发的、监控探活的、别的团队和主题的不收',
    `- 普通件至少 ${plan.minStandard} 件，可用的不低于 ${plan.targetPercent}%，没复核完的算不可用`,
    ...chances(plan),
    '',
    '## 转人工',
    '',
    ...plan.exceptions.map(
      (rule) =>
        `- ${kindText[rule.kind] ?? rule.kind}：至少 ${rule.min} 件，${rule.owner} 在 ${rule.withinMinutes} 分钟内接手，${contactText[rule.contact]}：${rule.action}`,
    ),
    '',
    '## 立刻停',
    '',
    '从开始收样到复盘，下面任何一件发生一次就停，重发的和不收的请求也算：',
    '',
    ...critical.events.map(({ what }) => `- ${what}`),
    '',
    `处理：${critical.owner} 在 ${critical.withinMinutes} 分钟内${firstText[critical.first]}，然后${critical.next}`,
    '',
    '## 基线和复核',
    '',
    `- 现在：${baseline.metric} ${baseline.before} ${baseline.unit}（${baseline.source}）`,
    `- 之后怎么量：${baseline.again}`,
    `- 复核：${reviewers.first}、${reviewers.second} 各自判断，不一致由 ${reviewers.decider} 定`,
    ...plan.rerun.map(
      ({ when, scope, how }) => `- ${whenText[when]}之后：重跑${scopeText[scope]}。${how}`,
    ),
    '',
    '## 四种决定',
    '',
    ...(['stop', 'hold', 'iterate', 'pilot'] as const).map(
      (key) =>
        `- ${decisionText[key]}：${plan.exits[key].owner}，${plan.exits[key].action}${condition(key, plan.exits)}`,
    ),
    '',
    '## 达标之后',
    '',
    `- 开放给 ${pilot.users.join('、')}，每天最多 ${pilot.perDay} 件，共 ${pilot.days} 天`,
    '',
  ].join('\n');
}
