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

export function createStreamMeter(now: () => number = () => performance.now()): StreamMeter {
  const startedAt = now();
  const pieces: { at: number; length: number }[] = [];
  let result: ReplyStats | undefined;

  return {
    chunk(text) {
      if (text.length > 0) pieces.push({ at: now(), length: text.length });
    },
    end(outcome) {
      if (result) return undefined;
      const endedAt = now();
      const times = [...pieces.map(({ at }) => at), endedAt];
      const [first] = pieces;
      const talking = (pieces.at(-1)?.at ?? 0) - (first?.at ?? 0);
      const chars = pieces.reduce((sum, { length }) => sum + length, 0);
      result = {
        duration: endedAt - startedAt,
        stalls: first
          ? times.filter((at, index) => at - (times[index - 1] ?? at) > 2000).length
          : 0,
        speed: talking > 0 ? Math.round(chars / (talking / 1000)) : 0,
        outcome,
      };
      if (first) result.first = first.at - startedAt;
      return result;
    },
  };
}
