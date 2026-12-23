/** 几家公司一口气各发起 200 次运行，名额刚派完，乙公司来了 1 次。名额 20 个，每次 20 秒 */

const SLOTS = 20;
const RUN_SECONDS = 20;

interface Policy {
  /** 一家公司最多占几个名额 */
  perTenant: number;
  /** 有名额空出来，下一个给谁：排在最前面的，还是正在跑的最少的那家 */
  pick: 'first-come' | 'fewest-running';
  /** 正在跑的一样多时，看不看谁最久没派到 */
  leastRecent: boolean;
}

// #region pick
/**
 * 返回下一个轮到哪家，都不能跑就返回 undefined。
 * waiting 是还在排队的各家，按先来后到；lastTurn 记着每家上一次派到是第几轮
 */
function nextOf(
  waiting: string[],
  running: string[],
  lastTurn: Map<string, number>,
  { perTenant, pick, leastRecent }: Policy,
): string | undefined {
  const countOf = (tenant: string) => running.filter((item) => item === tenant).length;
  // 没派到过的算第 0 轮，排在最前面
  const turnOf = (tenant: string) => (leastRecent ? (lastTurn.get(tenant) ?? 0) : 0);
  const able = waiting.filter((tenant) => countOf(tenant) < perTenant);
  if (pick === 'first-come') return able[0];
  return able.sort((a, b) => countOf(a) - countOf(b) || turnOf(a) - turnOf(b))[0];
}
// #endregion pick

/** 返回乙等了几秒，甲的 200 次几秒做完 */
function play(busy: string[], policy: Policy): { waited: number; batchDone: number } {
  /** 各家还排着几次，按先来后到 */
  const left = new Map(busy.map((tenant) => [tenant, 200]));
  const lastTurn = new Map<string, number>();
  let running: { tenant: string; endsAt: number }[] = [];
  let turn = 0;
  let waited = 0;
  let batchDone = 0;
  const dispatch = (now: number) => {
    while (running.length < SLOTS) {
      const names = running.map((run) => run.tenant);
      const tenant = nextOf([...left.keys()], names, lastTurn, policy);
      if (tenant === undefined) return;
      const rest = left.get(tenant)! - 1;
      if (rest === 0) left.delete(tenant);
      else left.set(tenant, rest);
      turn += 1;
      lastTurn.set(tenant, turn);
      running.push({ tenant, endsAt: now + RUN_SECONDS });
      if (tenant === '乙') waited = now;
      if (tenant === '甲') batchDone = now + RUN_SECONDS;
    }
  };
  for (let now = 0; now === 0 || left.size > 0; now += 1) {
    running = running.filter((run) => run.endsAt > now);
    dispatch(now);
    if (now === 0) {
      left.set('乙', 1);
      dispatch(now);
    }
  }
  return { waited, batchDone };
}

const cap = { perTenant: 15, leastRecent: true };
for (const busy of [['甲'], ['甲', '丙']]) {
  console.log(`${busy.join('、')}${busy.length > 1 ? '同时' : '一家'}在跑批量`);
  for (const [title, policy] of [
    ['先来先做', { ...cap, perTenant: SLOTS, pick: 'first-come' }],
    ['每家最多 15 个', { ...cap, pick: 'first-come' }],
    ['每家最多 15 个，再加轮流', { ...cap, pick: 'fewest-running' }],
  ] satisfies [string, Policy][]) {
    const { waited, batchDone } = play(busy, policy);
    console.log(`  ${title}：乙等 ${waited} 秒，甲的 200 次 ${batchDone} 秒做完`);
  }
}

console.log('忙的家数和名额一样多，或者更多，都有上限也都轮流');
for (const count of [20, 40]) {
  const busy = Array.from({ length: count }, (_, index) => (index === 0 ? '甲' : `第${index}家`));
  for (const [title, leastRecent] of [
    ['一样多时给排在最前面的', false],
    ['一样多时给最久没派到的', true],
  ] satisfies [string, boolean][]) {
    const { waited } = play(busy, { perTenant: 15, pick: 'fewest-running', leastRecent });
    console.log(`  ${count} 家，${title}：乙等 ${waited} 秒`);
  }
}
