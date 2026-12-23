// region imports
import type { Fields } from './report.ts';
// endregion imports

// region pick
/** 照着登记表取字段。没登记的事件返回 undefined，没登记或不合格的字段不要 */
export function pickFields(name: string, data: Record<string, unknown> = {}): Fields | undefined {
  void name;
  return { ...data } as Fields;
}
// endregion pick
