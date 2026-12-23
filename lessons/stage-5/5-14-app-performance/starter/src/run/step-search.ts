// region search
import type { ToolSpan } from '../projection/model.ts';

/** 名称、参数和结果里含有关键词的步骤，不分大小写 */
export function searchSteps(steps: readonly ToolSpan[], query: string): readonly ToolSpan[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === '') return steps;
  return steps.filter((step) =>
    `${step.name} ${JSON.stringify(step.arguments)} ${JSON.stringify(step.result)}`
      .toLowerCase()
      .includes(wanted),
  );
}
// endregion search
