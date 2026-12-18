export type EvidenceJob<T> = () => T | PromiseLike<T>;

export type EvidenceResult<T> =
  { status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown };

export function collectEvidence<T>(
  jobs: readonly EvidenceJob<T>[],
  limit: number,
): Promise<EvidenceResult<T>[]> {
  void jobs;
  void limit;
  return Promise.resolve([]);
}
