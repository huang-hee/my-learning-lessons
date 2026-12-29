/** 验证计划和复核记录的类型，和具体业务无关，换一个客户可以原样拿去用 */

// #region row
/** 一条复核记录 */
export interface ReviewRow {
  id: string;
  receivedAt: string;
  team: string;
  topic: string;
  /** case 是首次收到的业务请求，retry 是同一件事重发，health-check 是监控探活 */
  origin: 'case' | 'retry' | 'health-check';
  /** standard 是普通件，其余是计划里写的例外种类 */
  scenario: string;
  outcome: 'usable' | 'handed-off' | 'incorrect' | 'pending';
  /** 这条请求引发了计划里写的严重事件 */
  critical: boolean;
}

export interface Summary {
  usable: number;
  standardTotal: number;
  /** 每类例外收到几件，计划里写了的种类都要有，没收到写 0 */
  exceptionCoverage: Record<string, number>;
  failedHandoffs: string[];
  criticalIds: string[];
}

export type Decision = 'stop' | 'hold' | 'iterate' | 'pilot';
// #endregion row

// #region plan
export interface Plan {
  /** 这一轮要决定什么 */
  question: string;
  /** 一件普通件满足什么才算可用 */
  usableWhen: string;
  /** 观察窗口，含开始，不含结束，带时区 */
  startAt: string;
  endAt: string;
  /** 哪一刻复盘、作决定 */
  reviewAt: string;
  team: string;
  topic: string;
  minStandard: number;
  targetPercent: number;
  exceptions: ExceptionRule[];
  critical: CriticalRule;
  baseline: {
    metric: string;
    before: number;
    unit: string;
    source: string;
    again: string;
  };
  reviewers: { first: string; second: string; decider: string };
  rerun: RerunRule[];
  exits: Exits;
  /** 达标之后开放给谁、每天最多几件、开放几天 */
  pilot: { users: string[]; perDay: number; days: number };
}
// #endregion plan

// #region exception
/** 必须转人工的一类情况 */
export interface ExceptionRule {
  kind: string;
  /** 这一轮至少要遇到几件 */
  min: number;
  owner: string;
  withinMinutes: number;
  /** 怎样联系提出的人：打电话、发消息、不用联系 */
  contact: 'phone' | 'message' | 'none';
  action: string;
}

/** 发生一次就要停的严重事件 */
export interface CriticalRule {
  /** kind 从 case.ts 的名单里选，what 用业务方看得懂的话写 */
  events: { kind: string; what: string }[];
  owner: string;
  withinMinutes: number;
  /** 第一步做什么：关掉入口、开会评估、先记录 */
  first: 'close-entry' | 'hold-meeting' | 'log-only';
  /** 第一步之后要做的事 */
  next: string;
}
// #endregion exception

// #region exits
export interface RerunRule {
  /** 改了什么之后：换模型、改提示词、标准答案有变 */
  when: 'model' | 'prompt' | 'answer';
  /** 重跑哪些：全部样本、只有上次没过的、只有受影响的 */
  scope: 'all' | 'failed' | 'affected';
  /** 重跑时怎么做，例如每条跑几次 */
  how: string;
}

interface Exit {
  owner: string;
  action: string;
}

/** 到哪里为止，二选一 */
export type Limit =
  // 最多改几轮
  | { maxRounds: number; until?: never }
  // 到哪一天，写成 2026-08-07
  | { until: string; maxRounds?: never };

/** 四种决定各由谁做什么 */
export interface Exits {
  stop: Exit;
  /** keepsTarget：补样本的时候，件数和门槛都不变 */
  hold: Exit & { keepsTarget: boolean };
  iterate: Exit & { limit: Limit };
  pilot: Exit;
}
// #endregion exits
