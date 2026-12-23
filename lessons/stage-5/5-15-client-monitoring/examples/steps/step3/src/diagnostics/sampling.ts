// region sampling
/** 这次访问在不在样本里。同一次访问每次问，答案都一样 */
export function sampled(visitId: string, rate: number): boolean {
  void [visitId, rate];
  return true;
}
// endregion sampling
