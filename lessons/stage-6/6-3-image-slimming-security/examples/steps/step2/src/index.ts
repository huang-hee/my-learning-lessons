import type { ImageEvidence, ScanEvidence, ScanResult } from './evidence.ts';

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

// region runtime
export function runsWithoutRoot(image: ImageEvidence): boolean {
  return Number.isSafeInteger(image.effectiveUid) && image.effectiveUid > 0;
}

export function omitsBuildInputs(image: ImageEvidence): boolean {
  return image.buildInputsPresent === false;
}
// endregion runtime

export function summarizeScan(scan: ScanEvidence): ScanResult {
  void scan;
  return 'not-run';
}
