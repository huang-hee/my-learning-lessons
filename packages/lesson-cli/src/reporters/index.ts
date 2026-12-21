import type { LessonJson } from '../lesson-json.ts';
import { cargoAdapter } from './cargo.ts';
import { goAdapter } from './go.ts';
import { junitAdapter } from './junit.ts';
import type { ReporterAdapter } from './types.ts';

export type { CaseResult, ReporterAdapter } from './types.ts';

/** lesson.json 的 test.reporter 到适配器的映射。 */
export const reporterAdapters: Record<LessonJson['test']['reporter'], ReporterAdapter> = {
  junit: junitAdapter,
  cargo: cargoAdapter,
  go: goAdapter,
};
