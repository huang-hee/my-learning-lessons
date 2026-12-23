import type { LessonJson } from '../lesson-json.ts';
import { cargoAdapter } from './cargo.ts';
import { junitAdapter } from './junit.ts';
import { reportAdapter } from './report.ts';
import type { ReporterAdapter } from './types.ts';

export {
  JudgeEnvironmentError,
  type CaseResult,
  type ReporterAdapter,
  type Unchecked,
} from './types.ts';

/** lesson.json 的 test.reporter 到适配器的映射。 */
export const reporterAdapters: Record<LessonJson['test']['reporter'], ReporterAdapter> = {
  junit: junitAdapter,
  cargo: cargoAdapter,
  go: reportAdapter,
  java: reportAdapter,
};
