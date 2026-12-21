export type Language = 'Node.js' | 'Python' | 'Rust' | 'Go';

export interface LanguageMeasurement {
  language: Language;
  requests: number;
  elapsedMs: number;
  throughput: number;
  memoryMb: number;
}

export interface ComparisonReport {
  spec: string;
  workload: { requests: number; payloadBytes: number; iterations: number };
  measurements: LanguageMeasurement[];
  experienceNotes: Record<Language, string>;
  limitations: string[];
}

export function buildComparisonReport(): ComparisonReport {
  return {
    spec: '',
    workload: { requests: 0, payloadBytes: 0, iterations: 0 },
    measurements: [],
    experienceNotes: {} as Record<Language, string>,
    limitations: [],
  };
}
