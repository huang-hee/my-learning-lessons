/** 一次请求结束后，代理记下的一行 */
export interface Sample {
  /** 请求结束的时刻，毫秒 */
  at: number;
  version: string;
  /** 连不上服务时代理返回 502 */
  status: number;
  /** 收到第一段正文用了多久，一段都没收到是 null */
  ttftMs: number | null;
  /** 有没有收到结尾的 done 事件：状态码是 200，流也可能中途断掉 */
  completed: boolean;
}

/** 一个窗口：某个版本在一段时间里的统计 */
export interface WindowStats {
  version: string;
  from: number;
  to: number;
  requests: number;
  failures: number;
  /** 没有请求时是 null，不是 0 */
  errorRate: number | null;
  /** 没有成功的请求时是 null */
  ttftP95Ms: number | null;
}

/** ok 达标，breach 超标，thin 请求太少、说明不了什么 */
export type Verdict = 'ok' | 'breach' | 'thin';

export interface Policy {
  /** 一个窗口多长 */
  windowMs: number;
  /** 窗口里至少要有这么多请求才下结论 */
  minRequests: number;
  maxErrorRate: number;
  maxTtftP95Ms: number;
  /** 连续几个窗口超标就回滚 */
  breachWindows: number;
  /** 连续几个窗口达标才放量，回滚后也用它判断恢复 */
  okWindows: number;
}

export type Fault = 'slow' | 'errors' | 'cut' | 'exit';

export interface Action {
  what: string;
  owner: string;
  doneWhen: string;
}

export type DrillEvent =
  | { kind: 'publish'; at: number; version: string; percent: number }
  | { kind: 'window'; at: number; stats: WindowStats; verdict: Verdict }
  | { kind: 'fault'; at: number; version: string; fault: Fault }
  | { kind: 'rollback'; at: number; from: string; to: string; reason: string }
  | { kind: 'recover'; at: number }
  | { kind: 'close'; at: number; actions: Action[] };

export type Phase = 'planned' | 'released' | 'degraded' | 'rolled_back' | 'recovered' | 'closed';

export interface DrillRecord {
  id: string;
  owner: string;
  /** 演练开始前线上的版本，也是回滚的目标 */
  stable: string;
  /** 这次要发布的版本 */
  candidate: string;
  policy: Policy;
  phase: Phase;
  events: DrillEvent[];
}

/** 演练要用的环境。lab/lab.ts 是真实进程，判题换成虚拟时钟 */
export interface Lab {
  now(): number;
  sleep(ms: number): Promise<void>;
  /** 启动一个版本。返回时端口已经打开，不代表能接业务 */
  start(version: string): Promise<void>;
  /** 等就绪检查通过，到时间还没通过返回 false */
  waitReady(version: string, timeoutMs: number): Promise<boolean>;
  /** 把百分之几的会话交给新版本，其余给旧版本 */
  setPercent(percent: number): void;
  inject(version: string, fault: Fault): void;
  /** 到现在为止结束的全部请求 */
  samples(): readonly Sample[];
  /** 等这个版本手上的请求做完，然后停掉它 */
  stop(version: string): Promise<void>;
}

export interface DrillPlan {
  id: string;
  owner: string;
  stable: string;
  candidate: string;
  policy: Policy;
  /** 依次放到百分之几 */
  steps: number[];
  readyTimeoutMs: number;
  /** 放到最后一档以后注入哪种故障 */
  fault: Fault;
  /** 每个阶段最多看几个窗口，超过就不再等 */
  maxWindows: number;
  actions: Action[];
}
