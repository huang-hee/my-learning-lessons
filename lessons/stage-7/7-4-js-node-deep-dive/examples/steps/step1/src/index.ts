// #region sequential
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
  for (const job of jobs) {
    try {
      results.push({ status: 'fulfilled', value: await job() });
    } catch (reason) {
      results.push({ status: 'rejected', reason });
    }
  }
  return results;
}
// #endregion sequential
