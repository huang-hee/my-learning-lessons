// region types
export type Outcome = 'completed' | 'cancelled' | 'interrupted';

export type ReplyStats = {
  /** 从发出到第一个字。一个字都没有就没有这一项 */
  first?: number;
  duration: number;
  /** 有字之后，超过 2 秒没有新内容的次数 */
  stalls: number;
  /** 有字之后平均每秒多少个字 */
  speed: number;
  outcome: Outcome;
};

export type StreamMeter = {
  chunk: (text: string) => void;
  /** 只有第一次调用返回结果 */
  end: (outcome: Outcome) => ReplyStats | undefined;
};
// endregion types

// region meter
/** 发出问题时创建，之后每来一段文字调用一次 chunk */
export function createStreamMeter(now: () => number = () => performance.now()): StreamMeter {
  void now;
  return { chunk() {}, end: () => undefined };
}
// endregion meter
