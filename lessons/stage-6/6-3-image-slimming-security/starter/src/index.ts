import type { ImageEvidence, ScanEvidence, ScanResult } from './evidence.ts';

export function savedBytes(baseline: ImageEvidence, optimized: ImageEvidence): number | null {
  void [baseline, optimized];
  return null;
}

export function preservesResponses(baseline: ImageEvidence, optimized: ImageEvidence): boolean {
  void [baseline, optimized];
  return false;
}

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
