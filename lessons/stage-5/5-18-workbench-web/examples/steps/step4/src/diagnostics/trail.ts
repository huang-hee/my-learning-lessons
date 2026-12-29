// 面包屑：只记最近几步，满了挤掉最早的。练习里不用改。
import type { Crumb, Fields } from './report.ts';

export function createTrail(limit: number) {
  let steps: { name: string; at: number; data: Fields }[] = [];
  return {
    add(name: string, data: Fields) {
      steps = [...steps, { name, at: performance.now(), data }].slice(-limit);
    },
    read(): Crumb[] {
      const now = performance.now();
      return steps.map(({ name, at, data }) => ({ name, ago: Math.round(now - at), data }));
    },
  };
}
