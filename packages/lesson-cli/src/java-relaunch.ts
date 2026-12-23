/**
 * 用例让测试进程退出以后（System.exit、停不下来的死循环），适配器再起一个进程跑剩下的用例。
 * 这里决定还来不来得及再起、再起的进程最多跑多久：来不及时剩下的标成没验证。
 */

/** 直接运行适配器时用的总限时，和判题的默认值一样 */
const DEFAULT_BUDGET_MS = 120_000;
/** 从启动 Maven 到测试进程跑起第一条用例，留这么久 */
const STARTUP_MS = 10_000;
/** 留给结束进程、写结果和收尾的时间 */
const MARGIN_MS = 3000;

/** 判题的总限时，判题命令通过 LESSON_TIMEOUT_MS 传进来 */
export function judgeBudgetMs(env: NodeJS.ProcessEnv): number {
  return Number(env.LESSON_TIMEOUT_MS) || DEFAULT_BUDGET_MS;
}

/**
 * spentMs 是已经计入限时的时间，下载依赖的那一段不算。
 * 剩下的时间够启动进程、再把一条用例跑满限时，才再起一个。
 * 和总限时比，不和固定的秒数比：编译和启动在慢的电脑上要久得多，固定的秒数会让后面的用例在慢的电脑上轮不到。
 */
export function canRelaunch(spentMs: number, budgetMs: number, caseTimeoutMs: number): boolean {
  return budgetMs - spentMs >= STARTUP_MS + caseTimeoutMs;
}

/**
 * 再起的进程最多跑这么久，到时间就结束它。
 * 它要把剩下的用例都跑一遍，里面可能还有好几条卡住的，一条一条超时加起来会越过总限时。
 * 等到判题命令来结束，这一次就算成判题超时；自己先停，已经有结论的照常给出，其余的标成没验证。
 */
export function relaunchTimeoutMs(spentMs: number, budgetMs: number): number {
  return Math.max(0, budgetMs - spentMs - MARGIN_MS);
}
