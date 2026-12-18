import type { ImageEvidence, ScanEvidence, ScanResult } from './evidence.ts';

// region comparison
export function savedBytes(baseline: ImageEvidence, optimized: ImageEvidence): number | null {
  const sizes = [baseline.sizeBytes, optimized.sizeBytes];
  if (
    baseline.platform !== optimized.platform ||
    !sizes.every((size) => Number.isSafeInteger(size) && size > 0)
  ) {
    return null;
  }

  return baseline.sizeBytes - optimized.sizeBytes;
}

export function preservesResponses(baseline: ImageEvidence, optimized: ImageEvidence): boolean {
  return (
    baseline.policy.status === 200 &&
    baseline.missing.status === 404 &&
    baseline.policy.status === optimized.policy.status &&
    baseline.policy.body === optimized.policy.body &&
    baseline.missing.status === optimized.missing.status &&
    baseline.missing.body === optimized.missing.body
  );
}
// endregion comparison

export function runsWithoutRoot(image: ImageEvidence): boolean {
  void image;
  return false;
}

export function omitsBuildInputs(image: ImageEvidence): boolean {
  void image;
  return false;
}

export function summarizeScan(scan: ScanEvidence): ScanResult {
  void scan;
  return 'not-run';
}
