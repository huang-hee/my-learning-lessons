import type { Sample, WindowStats } from './types.ts';

export interface WindowRange {
  version: string;
  from: number;
  to: number;
}

/** 一遍循环边走边数，不先筛成数组 */
export function summarize(samples: readonly Sample[], range: WindowRange): WindowStats {
  let requests = 0;
  let failures = 0;
  const ttfts: number[] = [];
  for (const { at, version, status, completed, ttftMs } of samples) {
    if (version !== range.version || at < range.from || at >= range.to) continue;
    requests += 1;
    const callersFault = Math.floor(status / 100) === 4;
    if (callersFault) continue;
    if (status >= 500 || !completed) failures += 1;
    else if (ttftMs !== null) ttfts.push(ttftMs);
  }
  ttfts.sort((left, right) => left - right);
  let ttftP95Ms: number | null = null;
  if (ttfts.length > 0) ttftP95Ms = ttfts[Math.ceil(ttfts.length * 0.95) - 1] ?? null;
  return {
    version: range.version,
    from: range.from,
    to: range.to,
    requests,
    failures,
    errorRate: requests > 0 ? failures / requests : null,
    ttftP95Ms,
  };
}
