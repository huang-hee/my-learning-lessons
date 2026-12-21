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
    spec: '同一请求规格：读取 256 字节 JSON，返回状态码、长度和校验和，不访问外网',
    workload: { requests: 400, payloadBytes: 256, iterations: 4 },
    measurements: [],
    experienceNotes: {} as Record<Language, string>,
    limitations: [],
  };
}
