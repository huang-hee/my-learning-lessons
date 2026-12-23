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
const STALL_MS = 2000;

/** 发出问题时创建，之后每来一段文字调用一次 chunk */
export function createStreamMeter(now: () => number = () => performance.now()): StreamMeter {
  const startedAt = now();
  let firstAt: number | undefined;
  let lastAt = startedAt;
  let chars = 0;
  let stalls = 0;
  let ended = false;

  /** 等第一个字的时间算在 first 里，不算停顿 */
  function countStall(at: number) {
    if (firstAt !== undefined && at - lastAt > STALL_MS) stalls += 1;
  }

  return {
    chunk(text) {
      // 只有角色、没有文字的片段不算
      if (ended || text === '') return;
      const at = now();
      countStall(at);
      firstAt ??= at;
      lastAt = at;
      chars += text.length;
    },
    end(outcome) {
      if (ended) return undefined;
      ended = true;
      const at = now();
      countStall(at);
      const talking = lastAt - (firstAt ?? lastAt);
      return {
        ...(firstAt !== undefined && { first: firstAt - startedAt }),
        duration: at - startedAt,
        stalls,
        speed: talking > 0 ? Math.round((chars / talking) * 1000) : 0,
        outcome,
      };
    },
  };
}
// endregion meter
