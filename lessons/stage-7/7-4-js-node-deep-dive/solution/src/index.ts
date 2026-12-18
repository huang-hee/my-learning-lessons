// #region concurrent
export type EvidenceJob<T> = () => T | PromiseLike<T>;

export type EvidenceResult<T> =
  { status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown };

export async function collectEvidence<T>(
  jobs: readonly EvidenceJob<T>[],
  limit: number,
): Promise<EvidenceResult<T>[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError('并发上限须为正的安全整数');
  }

  const results: EvidenceResult<T>[] = [];
  let nextIndex = 0;

  async function runSlot(): Promise<void> {
    while (nextIndex < jobs.length) {
      const index = nextIndex++;
      const job = jobs[index]!;
      try {
        results[index] = { status: 'fulfilled', value: await job() };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }

  const slots = Array.from({ length: Math.min(jobs.length, limit) }, () => runSlot());
  await Promise.all(slots);
  return results;
}
// #endregion concurrent
