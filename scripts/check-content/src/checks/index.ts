import type { ContentCheck } from '../types.ts';
import { lessonJsonCheck } from './lesson-json.ts';
import { lessonOrderCheck } from './lesson-order.ts';
import { lessonTextCheck } from './lesson-text.ts';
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
  sectionOrderCheck,
  placeholderCheck,
  quizOptionsCheck,
  lessonOrderCheck,
];

/** pnpm check:size：发布体积，要在 pnpm build 之后运行。 */
export const sizeChecks: readonly ContentCheck[] = [lessonImagesCheck, buildSizeCheck];
