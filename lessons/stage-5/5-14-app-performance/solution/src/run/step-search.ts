// region search
import type { ToolSpan } from '../projection/model.ts';

/** 每一步可供搜索的文字。步骤对象不变，文字就不用重新生成；步骤没人用了，这里的也跟着回收 */
const texts = new WeakMap<ToolSpan, string>();

function textOf(step: ToolSpan): string {
  let text = texts.get(step);
  if (text === undefined) {
    text = `${step.name} ${JSON.stringify(step.arguments)} ${JSON.stringify(step.result)}`;
    text = text.toLowerCase();
    texts.set(step, text);
  }
  return text;
}

/** 名称、参数和结果里含有关键词的步骤，不分大小写 */
export function searchSteps(steps: readonly ToolSpan[], query: string): readonly ToolSpan[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === '') return steps;
  return steps.filter((step) => textOf(step).includes(wanted));
}
// endregion search
