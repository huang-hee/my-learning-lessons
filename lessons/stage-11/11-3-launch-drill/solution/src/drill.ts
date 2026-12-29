// region imports
import { decide, judge, type Decision } from './decide.ts';
import { append, startRecord } from './record.ts';
import type { DrillEvent, DrillPlan, DrillRecord, Lab, Verdict } from './types.ts';
import { summarize } from './window.ts';
// endregion imports

export interface DrillResult {
  record: DrillRecord;
  /** 演练没走完的原因，走完了是 null */
  failure: string | null;
}

// region run
export async function runDrill(lab: Lab, plan: DrillPlan): Promise<DrillResult> {
  const { stable, candidate, policy } = plan;
  let record = startRecord(plan);
  let failure: string | null = null;
  const log = (event: DrillEvent) => {
    record = append(record, event);
  };
  // endregion run

  // region observe
  /** 一个窗口接一个窗口地看，得到想等的结论就停，最多看 maxWindows 个 */
  async function observe(version: string, until: readonly Decision[]): Promise<Decision> {
    const verdicts: Verdict[] = [];
    let from = lab.now();
    while (verdicts.length < plan.maxWindows) {
      await lab.sleep(policy.windowMs);
      const to = lab.now();
      const stats = summarize(lab.samples(), { version, from, to });
      const verdict = judge(stats, policy);
      verdicts.push(verdict);
      log({ kind: 'window', at: to, stats, verdict });
      const decision = decide(verdicts, policy);
      if (until.includes(decision)) return decision;
      from = to; // 下一个窗口接着这一刻开始，每个请求只算一次
    }
    return 'wait';
  }

  /** 先切流量再记录：记录上的时刻以后，不再有新请求进新版本 */
  function switchBack(reason: string): void {
    lab.setPercent(0);
    log({ kind: 'rollback', at: lab.now(), from: candidate, to: stable, reason });
  }
  // endregion observe

  // region release
  /** 一档一档放量，全部达标才返回 promote */
  async function release(): Promise<Decision> {
    let decision: Decision = 'wait';
    for (const percent of plan.steps) {
      lab.setPercent(percent);
      log({ kind: 'publish', at: lab.now(), version: candidate, percent });
      decision = await observe(candidate, ['promote', 'rollback']);
      if (decision !== 'promote') break;
    }
    return decision;
  }

  /** 注入故障，等监控自己发现，返回回滚的理由 */
  async function breakIt(): Promise<string> {
    lab.inject(candidate, plan.fault);
    log({ kind: 'fault', at: lab.now(), version: candidate, fault: plan.fault });
    const decision = await observe(candidate, ['rollback']);
    return decision === 'rollback' ? '连续超标' : '监控没有发现故障，到时间切回';
  }
  // endregion release

  // region finish
  try {
    await lab.start(candidate);
    if (!(await lab.waitReady(candidate, plan.readyTimeoutMs))) {
      throw new Error(`${candidate} 在 ${plan.readyTimeoutMs} 毫秒内没有就绪`);
    }
    const released = await release();
    switchBack(released === 'promote' ? await breakIt() : `放量时的结论是 ${released}`);
    if ((await observe(stable, ['promote'])) !== 'promote') {
      throw new Error(`切回 ${stable} 以后仍然没有恢复`);
    }
    log({ kind: 'recover', at: lab.now() });
    log({ kind: 'close', at: lab.now(), actions: plan.actions });
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    if (record.phase === 'released' || record.phase === 'degraded') {
      switchBack(`演练中断：${failure}`);
    }
  } finally {
    lab.setPercent(0);
    await lab.stop(candidate);
  }
  return { record, failure };
}
// endregion finish
