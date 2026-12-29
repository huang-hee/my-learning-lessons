// region imports
import { CATALOG, type Rule } from './catalog.ts';
import type { Fields, FieldValue } from './report.ts';
// endregion imports

// region pick
/** 照着登记表取字段。没登记的事件返回 undefined，没登记或不合格的字段不要 */
export function pickFields(name: string, data: Record<string, unknown> = {}): Fields | undefined {
  if (!Object.hasOwn(CATALOG, name)) return undefined;
  const fields: Fields = {};
  for (const [key, rule] of Object.entries(CATALOG[name]!.fields)) {
    const value = Object.hasOwn(data, key) ? accept(rule, data[key]) : undefined;
    if (value !== undefined) fields[key] = value;
  }
  return fields;
}

function accept(rule: Rule, value: unknown): FieldValue | undefined {
  if (typeof rule === 'object') {
    return typeof value === 'string' && rule.oneOf.includes(value) ? value : undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return rule === 'ratio' ? Math.round(value * 1000) / 1000 : Math.round(value);
}
// endregion pick
