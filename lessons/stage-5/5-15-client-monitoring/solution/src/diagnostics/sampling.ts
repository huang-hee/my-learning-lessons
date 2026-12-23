// region sampling
import { hash } from './hash.ts';

/** 这次访问在不在样本里。同一次访问每次问，答案都一样 */
export function sampled(visitId: string, rate: number): boolean {
  return hash(visitId) / 2 ** 32 < rate;
}
// endregion sampling
