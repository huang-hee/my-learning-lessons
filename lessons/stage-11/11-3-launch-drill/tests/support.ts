import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import type * as DecideModule from '../solution/src/decide.ts';
import type * as DrillModule from '../solution/src/drill.ts';
import type * as RecordModule from '../solution/src/record.ts';
import type {
  DrillEvent,
  DrillPlan,
  DrillRecord,
  Fault,
  Lab,
  Policy,
  Sample,
  WindowStats,
} from '../solution/src/types.ts';
import { summarize as referenceSummarize } from '../solution/src/window.ts';
import type * as WindowModule from '../solution/src/window.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

export const load = {
  window: () => import(join(target, 'src/window.ts')) as Promise<typeof WindowModule>,
  decide: () => import(join(target, 'src/decide.ts')) as Promise<typeof DecideModule>,
  record: () => import(join(target, 'src/record.ts')) as Promise<typeof RecordModule>,
  drill: () => import(join(target, 'src/drill.ts')) as Promise<typeof DrillModule>,
};

export function fail(what: string, expected: string, actual: string): never {
  throw new Error(`${what}\n期望：${expected}\n实际：${actual}`);
}

export const show = (value: unknown): string =>
  inspect(value, { breakLength: Infinity, compact: true, depth: 5 }).replace(/\s*\n\s*/g, ' ');

/** 被测代码抛出的错误也写成三段 */
export function attempt<Result>(what: string, run: () => Result): Result {
  try {
    return run();
  } catch (error) {
    fail(what, '返回结果', `抛出了错误：${error instanceof Error ? error.message : show(error)}`);
  }
}

export const policy: Policy = {
  windowMs: 1000,
  minRequests: 5,
  maxErrorRate: 0.05,
  maxTtftP95Ms: 500,
  breachWindows: 2,
  okWindows: 2,
};

export const plan: DrillPlan = {
  id: 'drill-1',
  owner: '小林',
  stable: 'v1',
  candidate: 'v2',
  policy,
  steps: [10, 50],
  readyTimeoutMs: 5000,
  fault: 'cut',
  maxWindows: 10,
  actions: [{ what: '补一条检查', owner: '小林', doneWhen: '注入 cut 时检查不通过' }],
};

/** 另一份计划，每个值都和上面的不同：练习代码要按传进来的计划走 */
export const otherPlan: DrillPlan = {
  id: 'drill-2',
  owner: '周宁',
  stable: 'blue',
  candidate: 'green',
  policy: {
    windowMs: 2000,
    minRequests: 8,
    maxErrorRate: 0.2,
    maxTtftP95Ms: 900,
    breachWindows: 4,
    okWindows: 3,
  },
  steps: [5, 20, 60],
  readyTimeoutMs: 8000,
  fault: 'slow',
  maxWindows: 7,
  actions: [{ what: '把上限写进发布说明', owner: '周宁', doneWhen: '发布说明里能查到' }],
};

/** 一个窗口事件，结论和数字对得上 */
export function windowEvent(
  at: number,
  version: string,
  verdict: 'ok' | 'breach' | 'thin',
  from = at - 1000,
): DrillEvent {
  const requests = verdict === 'thin' ? 1 : 100;
  const failures = verdict === 'breach' ? 100 : 0;
  const stats: WindowStats = {
    version,
    from,
    to: at,
    requests,
    failures,
    errorRate: failures / requests,
    ttftP95Ms: failures === 0 ? 20 : null,
  };
  return { kind: 'window', at, stats, verdict };
}

type Behavior = Partial<Pick<Sample, 'status' | 'ttftMs' | 'completed'>>;
export const BROKEN: Behavior = { status: 200, ttftMs: 20, completed: false };

export interface Scene {
  /** 新版本启动后多久就绪 */
  readyAfterMs?: number;
  /** 每个请求的结果，不写的字段按成功的请求补上 */
  behave?: (version: string, scene: FakeLab) => Behavior;
  /** 新版本占到百分之几时监控出错 */
  brokenAtPercent?: number;
  /** 每隔多少毫秒来一个请求，不写是 10 */
  everyMs?: number;
  /** 新版本的进程一启动就退出 */
  startFails?: boolean;
}

const LIMIT_MS = 10 * 60 * 1000;

/** 虚拟时钟：sleep 不等真实时间，把这段时间里的请求一次生成出来 */
export class FakeLab implements Lab {
  time = 1_700_000_000_000;
  percent = 0;
  injectedAt: number | null = null;
  injected: Fault | null = null;
  started = false;
  stopped = false;
  /** 虚拟时钟走过了上限，说明有一段等待没有尽头 */
  overran = false;
  readonly plan: DrillPlan;
  /** 流量比例每次变化的时刻 */
  readonly shifts: { at: number; percent: number }[] = [];
  /** 每次注入故障的时刻和对象 */
  readonly injections: { at: number; version: string; fault: Fault }[] = [];
  readonly mistakes: string[] = [];
  readonly #samples: Sample[] = [];
  readonly #scene: Scene;
  #ready = false;
  #count = 0;
  #clockReads = 0;

  constructor(scene: Scene = {}, drillPlan = plan) {
    this.#scene = scene;
    this.plan = drillPlan;
  }

  now(): number {
    this.#clockReads += 1;
    if (this.#clockReads > 200_000) throw new Error('一直在读时钟，没有调用 lab.sleep 等待');
    return this.time;
  }

  async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
    if (this.#scene.brokenAtPercent !== undefined && this.percent === this.#scene.brokenAtPercent) {
      throw new Error('监控连不上');
    }
    const until = this.time + ms;
    const everyMs = this.#scene.everyMs ?? 10;
    while (this.time + everyMs <= until) {
      this.time += everyMs;
      this.#request();
    }
    this.time = until;
    if (this.time - 1_700_000_000_000 > LIMIT_MS) {
      this.overran = true;
      throw new Error('演练过了 10 分钟还没有结束');
    }
  }

  #request(): void {
    this.#count += 1;
    // 37 和 100 互质：每 100 个请求里，正好有 percent 个进新版本
    const { stable, candidate } = this.plan;
    const version = (this.#count * 37) % 100 < this.percent ? candidate : stable;
    const result = this.#scene.behave?.(version, this) ?? {};
    this.#samples.push({
      at: this.time,
      version,
      status: 200,
      ttftMs: 20 + (this.#count % 13),
      completed: true,
      ...result,
    });
  }

  start(version: string): Promise<void> {
    if (version !== this.plan.candidate)
      this.mistakes.push(`启动了 ${version}，旧版本本来就在运行`);
    this.started = true;
    return this.#scene.startFails === true
      ? Promise.reject(new Error(`${version} 没有启动，退出码 1`))
      : Promise.resolve();
  }

  async waitReady(_version: string, timeoutMs: number): Promise<boolean> {
    if (!this.started) this.mistakes.push('新版本还没启动就在等它就绪');
    const needed = this.#scene.readyAfterMs ?? 300;
    await this.sleep(Math.min(needed, timeoutMs));
    this.#ready = needed <= timeoutMs;
    return this.#ready;
  }

  setPercent(percent: number): void {
    if (percent > 0 && !this.#ready) this.mistakes.push('新版本还没就绪就把流量切过去了');
    if (percent > 0 && this.stopped) this.mistakes.push('新版本已经停了还把流量切过去');
    if (percent !== this.percent) this.shifts.push({ at: this.time, percent });
    this.percent = percent;
  }

  inject(version: string, fault: Fault): void {
    if (version !== this.plan.candidate)
      this.mistakes.push(`故障 ${fault} 注入到了 ${version}，它是正在用的旧版本`);
    this.injections.push({ at: this.time, version, fault });
    this.injectedAt ??= this.time;
    this.injected ??= fault;
  }

  samples(): readonly Sample[] {
    return this.#samples;
  }

  stop(version: string): Promise<void> {
    if (version !== this.plan.candidate)
      this.mistakes.push(`停掉了 ${version}，它是正在用的旧版本`);
    else if (this.percent > 0) this.mistakes.push('新版本还有流量就停掉了');
    this.stopped = true;
    return Promise.resolve();
  }

  /** 流量回到 0 的时刻 */
  get switchedBackAt(): number | null {
    return this.shifts.findLast(({ percent }) => percent === 0)?.at ?? null;
  }
}

/** 注入故障以后新版本一直坏 */
export const brokenAfterFault =
  (delayMs = 0) =>
  (version: string, lab: FakeLab): Behavior =>
    version === lab.plan.candidate &&
    lab.injectedAt !== null &&
    lab.time >= lab.injectedAt + delayMs
      ? BROKEN
      : {};

/** 虚拟时钟下一次演练只要几十毫秒，这么久没有结果就是在等真实时间 */
const REAL_LIMIT_MS = 3000;

async function withinLimit<Result>(running: Promise<Result>): Promise<Result> {
  const waiting = new AbortController();
  const tooLong = sleep(REAL_LIMIT_MS, undefined, { signal: waiting.signal }).then(() =>
    fail(
      `判题等了 ${REAL_LIMIT_MS / 1000} 秒，没有等到 runDrill 的结果`,
      '等待用 lab.sleep，时间用 lab.now()：判题用的是虚拟时钟，不等真实时间',
      '还没有返回：检查有没有用 setTimeout、Date.now()，或者一个永远不会完成的 Promise',
    ),
  );
  try {
    return await Promise.race([running, tooLong]);
  } finally {
    waiting.abort();
    tooLong.catch(() => {});
  }
}

export async function drill(lab: FakeLab): Promise<DrillModule.DrillResult> {
  const { runDrill } = await load.drill();
  try {
    const result = await withinLimit(runDrill(lab, lab.plan));
    if (typeof result?.record !== 'object' || result.record === null) {
      fail('runDrill 没有返回演练记录', '返回 { record, failure }', show(result));
    }
    if (lab.overran) {
      fail(
        '每次等结论，最多看 maxWindows 个窗口',
        `看完 ${lab.plan.maxWindows} 个还没有结论就不再等`,
        '虚拟时钟走了 10 分钟，演练还没有结束',
      );
    }
    return result;
  } catch (error) {
    if (error instanceof Error && error.message.includes('\n期望：')) throw error;
    return fail(
      'runDrill 抛出了错误',
      '出错时也返回 { record, failure }，把原因写进 failure',
      error instanceof Error ? error.message : show(error),
    );
  }
}

export const kinds = (record: DrillRecord): string =>
  record.events.map((event) => event.kind).join('、') || '一个事件都没有';

/** 发布、故障、回滚的时刻和内容，都和环境里真的发生过的一样 */
export function checkActions(lab: FakeLab, record: DrillRecord): void {
  const { stable, candidate } = lab.plan;
  const compare = (what: string, real: unknown[], written: unknown[]) => {
    if (show(written) !== show(real))
      fail(`记录里的${what}和实际做的对不上`, show(real), show(written));
  };
  compare(
    '发布',
    lab.shifts
      .filter(({ percent }) => percent > 0)
      .map(({ at, percent }) => ({ at, version: candidate, percent })),
    record.events.flatMap((event) =>
      event.kind === 'publish'
        ? [{ at: event.at, version: event.version, percent: event.percent }]
        : [],
    ),
  );
  compare(
    '故障',
    lab.injections,
    record.events.flatMap((event) =>
      event.kind === 'fault' ? [{ at: event.at, version: event.version, fault: event.fault }] : [],
    ),
  );
  compare(
    '回滚',
    [{ at: lab.switchedBackAt, from: candidate, to: stable }],
    record.events.flatMap((event) =>
      event.kind === 'rollback' ? [{ at: event.at, from: event.from, to: event.to }] : [],
    ),
  );
}

/** 记录里每个窗口的数字，都用代理记下的请求重新算一遍 */
export function checkWindows(lab: FakeLab, record: DrillRecord): void {
  const { windowMs } = lab.plan.policy;
  const windows = record.events.filter((event) => event.kind === 'window');
  if (windows.length === 0) fail('演练走完了', '每看一个窗口就记一个 window 事件', kinds(record));
  for (const { at, stats } of windows) {
    const { version, from, to } = stats;
    if (at < to) {
      fail(`一个窗口统计到 ${to} 为止`, `窗口结束以后才记下来，at 不早于 ${to}`, `at 是 ${at}`);
    }
    if (!(to - from >= windowMs && to - from < windowMs * 2)) {
      fail(`policy.windowMs 是 ${windowMs}`, `窗口长 ${windowMs} 毫秒`, `长 ${to - from} 毫秒`);
    }
    const real = referenceSummarize(lab.samples(), { version, from, to });
    const same =
      stats.requests === real.requests &&
      stats.failures === real.failures &&
      stats.ttftP95Ms === real.ttftP95Ms &&
      Math.abs((stats.errorRate ?? -1) - (real.errorRate ?? -1)) < 1e-9;
    if (!same) {
      fail('记录里的窗口和代理记下的请求对不上', show(real), show(stats));
    }
  }
}
