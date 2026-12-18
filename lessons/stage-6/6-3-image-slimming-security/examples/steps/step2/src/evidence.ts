export type ResponseEvidence = {
  status: number;
  body: string;
};

export type ImageEvidence = {
  imageId: string;
  platform: string;
  sizeBytes: number;
  configuredUser: string;
  effectiveUid: number;
  buildInputsPresent: boolean;
  policy: ResponseEvidence;
  missing: ResponseEvidence;
  nodeVersion: string;
  debianPackageCount: number;
  buildToolMatches: readonly string[];
};

export type ScanEvidence =
  | { state: 'not-run' }
  | { state: 'database-unavailable' }
  | { state: 'matched'; matches: readonly string[] };

export type ScanResult = 'not-run' | 'database-unavailable' | 'no-matches' | 'matches-found';

export type Evidence = {
  baseline: ImageEvidence;
  optimized: ImageEvidence;
  scan: ScanEvidence;
};
