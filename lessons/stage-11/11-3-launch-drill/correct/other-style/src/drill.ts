import { judge } from './decide.ts';
import { append, startRecord } from './record.ts';
import type { DrillEvent, DrillPlan, DrillRecord, Lab, Verdict } from './types.ts';
import { summarize } from './window.ts';

export interface DrillResult {
  record: DrillRecord;
  failure: string | null;
}

/** 写成类：连续几个窗口自己数，切回后马上停掉新版本 */
class Drill {
  record: DrillRecord;
  readonly #lab: Lab;
  readonly #plan: DrillPlan;

  constructor(lab: Lab, plan: DrillPlan) {
    this.#lab = lab;
    this.#plan = plan;
    this.record = startRecord(plan);
  }

  #log(event: DrillEvent): void {
    this.record = append(this.record, event);
  }

  /** 等到连续 count 个窗口都是 wanted。出现连续的相反结论时返回 false */
  async #waitFor(version: string, wanted: Verdict, count: number, stopOnBreach: boolean) {
    const { policy, maxWindows } = this.#plan;
    let run = 0;
    let breaches = 0;
    for (let index = 0; index < maxWindows; index += 1) {
      const from = this.#lab.now();
      while (this.#lab.now() < from + policy.windowMs) await this.#lab.sleep(policy.windowMs / 4);
      const to = this.#lab.now();
      const stats = summarize(this.#lab.samples(), { version, from, to });
      const verdict = judge(stats, policy);
      this.#log({ kind: 'window', at: to, stats, verdict });
      run = verdict === wanted ? run + 1 : 0;
      breaches = verdict === 'breach' ? breaches + 1 : 0;
      if (run >= count) return true;
      if (stopOnBreach && breaches >= policy.breachWindows) return false;
    }
    return false;
  }

  #switchBack(reason: string): void {
    const { stable, candidate } = this.#plan;
    this.#lab.setPercent(0);
    this.#log({ kind: 'rollback', at: this.#lab.now(), from: candidate, to: stable, reason });
  }

  /** 不管停在哪一步都返回原因，走完了返回 null */
  async run(): Promise<string | null> {
    try {
      await this.#go();
      return null;
    } catch (error) {
      if (['released', 'degraded'].includes(this.record.phase)) this.#switchBack('演练中断');
      return String(error);
    } finally {
      await this.#lab.stop(this.#plan.candidate);
    }
  }

  async #go(): Promise<void> {
    const { stable, candidate, policy, steps, fault, actions, readyTimeoutMs } = this.#plan;
    await this.#lab.start(candidate);
    const ready = await this.#lab.waitReady(candidate, readyTimeoutMs);
    if (!ready) throw new Error('新版本没有就绪');
    let healthy = true;
    for (const percent of steps) {
      this.#lab.setPercent(percent);
      this.#log({ kind: 'publish', at: this.#lab.now(), version: candidate, percent });
      healthy = await this.#waitFor(candidate, 'ok', policy.okWindows, true);
      if (!healthy) break;
    }
    let reason = '放量没有达标';
    if (healthy) {
      this.#lab.inject(candidate, fault);
      this.#log({ kind: 'fault', at: this.#lab.now(), version: candidate, fault });
      const found = await this.#waitFor(candidate, 'breach', policy.breachWindows, false);
      reason = found ? '监控发现了故障' : '一直没有发现故障';
    }
    this.#switchBack(reason);
    await this.#lab.stop(candidate);
    if (!(await this.#waitFor(stable, 'ok', policy.okWindows, false))) throw new Error('没有恢复');
    this.#log({ kind: 'recover', at: this.#lab.now() });
    this.#log({ kind: 'close', at: this.#lab.now(), actions });
  }
}

export async function runDrill(lab: Lab, plan: DrillPlan): Promise<DrillResult> {
  const drill = new Drill(lab, plan);
  const failure = await drill.run();
  return { record: drill.record, failure };
}
