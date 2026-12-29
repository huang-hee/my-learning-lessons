import type { Sample, WindowStats } from './types.ts';

export interface WindowRange {
  version: string;
  /** 从这一刻开始，包含 */
  from: number;
  /** 到这一刻为止，不包含 */
  to: number;
}

// region summarize
/** 一次请求算不算失败：4xx 是调用方的问题，不算；200 但是流断了，算 */
export function isFailure(sample: Sample): boolean {
  if (sample.status >= 400 && sample.status < 500) return false;
  return sample.status >= 500 || !sample.completed;
}

export function summarize(samples: readonly Sample[], range: WindowRange): WindowStats {
  const inWindow = samples.filter(
    ({ version, at }) => version === range.version && at >= range.from && at < range.to,
  );
  const failures = inWindow.filter(isFailure).length;
  const ttfts = inWindow
    .filter((sample) => sample.status < 400 && sample.completed)
    .flatMap(({ ttftMs }) => (ttftMs === null ? [] : [ttftMs]))
    .sort((left, right) => left - right);
  return {
    ...range,
    requests: inWindow.length,
    failures,
    errorRate: inWindow.length === 0 ? null : failures / inWindow.length,
    ttftP95Ms: ttfts[Math.ceil(ttfts.length * 0.95) - 1] ?? null,
  };
}
// endregion summarize
