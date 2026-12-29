/**
 * 调研的四张表，和具体业务无关，换一个客户可以原样拿去用。
 * Source 是材料编号，Reads、Writes 是候选场景会读写的数据，Metric 是能从原始数据算出来的数字。
 */

// #region evidence
/** 这句话是怎么来的：自己经手过、听别人说的、对将来的想法 */
export type QuoteKind = '亲历' | '转述' | '意愿';

export interface Evidence<Source extends string> {
  id: string;
  source: Source;
  /** 从材料里逐字复制，不改写、不拼接 */
  quote: string;
  kind: QuoteKind;
  /** 用自己的话写：这句话能支持什么判断 */
  shows: string;
}

export interface Conflict<Metric extends string> {
  topic: string;
  /** 对不上的两条证据的编号 */
  sides: [string, string];
  status: '已查清' | '待核对';
  /** 靠原始数据查清的，写出是哪个数字 */
  settledBy?: { metric: Metric; count: number; of: number };
  finding: string;
  owner: string;
  due: string;
}
// #endregion evidence

// #region scenario
export interface ValueEstimate<Metric extends string> {
  weekly: { count: number; metric: Metric };
  /** 每件花的分钟数。from 写它的来源：导出表的列名，或证据编号 */
  minutes: { each: number; from: string };
  /** 能省下的比例，0～1。没试过之前只能是假设，所以写成一个范围 */
  saveable: { low: number; high: number; basis: string };
  /** 这几个数里哪个最不可靠，打算怎么补 */
  weakest: string;
}

export interface Scenario<Reads extends string, Writes extends string, Metric extends string> {
  id: string;
  name: string;
  /** 谁拿到结果、由谁确认 */
  user: string;
  reads: Reads[];
  /** 系统会直接改动的业务数据。只给建议、由人确认的写空数组 */
  writes: Writes[];
  evidence: string[];
  /** 算不出来时写 unknown，说明缺哪个数 */
  value: ValueEstimate<Metric> | { unknown: string };
  difficulty: { level: '低' | '中' | '高'; because: string };
  decision: '首轮' | '补证据' | '否决';
  reason: string;
  next: { owner: string; action: string; due: string };
}
// #endregion scenario

// #region scope
export interface Scope {
  goal: string;
  includes: { id: string; item: string; scenario: string }[];
  /** 不做什么。scenario 写评估表里的编号，不对应某个场景的可以不写 */
  excludes: { item: string; reason: string; scenario?: string }[];
  assumptions: { item: string; ifWrong: string }[];
  /** 要客户提供的东西 */
  needs: {
    item: string;
    owner: string;
    due: string;
    /** 晚了会怎样 */
    late?: string;
  }[];
  acceptance: {
    id: string;
    /** 对应 includes 里的编号 */
    covers: string;
    sample: string;
    pass: { atLeast: number; outOf: number };
    signer: string;
    due: string;
  }[];
  /** 中途提出的新要求怎么回应 */
  changes: {
    ask: string;
    answer: '换入' | '排后续' | '不做';
    cost: string;
    decider: string;
    due: string;
  }[];
  owners: { client: string; delivery: string };
}
// #endregion scope
