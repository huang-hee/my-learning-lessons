import type { ContentCheck } from '../types.ts';
import { codeReferencesCheck } from './code-references.ts';
import { goGradeNamesCheck } from './go-grade-names.ts';
import { lessonDepthCheck } from './lesson-depth.ts';
import { lessonJsonCheck } from './lesson-json.ts';
import { lessonOrderCheck } from './lesson-order.ts';
import { lessonTextCheck } from './lesson-text.ts';
import { mavenIdentitiesCheck } from './maven-identities.ts';
import { outlineCheck } from './outline.ts';
import { buildSizeCheck, lessonImagesCheck } from './publish-size.ts';
import { quizOptionsCheck } from './quiz-options.ts';
import { inlineCodeCheck, placeholderCheck, sectionOrderCheck } from './text-structure.ts';

/** pnpm check:content：在总表结构校验通过后依次执行，不依赖构建结果。 */
export const contentChecks: readonly ContentCheck[] = [
  outlineCheck,
  lessonJsonCheck,
  lessonTextCheck,
  inlineCodeCheck,
  codeReferencesCheck,
  sectionOrderCheck,
  placeholderCheck,
  quizOptionsCheck,
  lessonOrderCheck,
  lessonDepthCheck,
  goGradeNamesCheck,
  mavenIdentitiesCheck,
];

/** pnpm check:size：发布体积，要在 pnpm build 之后运行。 */
export const sizeChecks: readonly ContentCheck[] = [lessonImagesCheck, buildSizeCheck];
