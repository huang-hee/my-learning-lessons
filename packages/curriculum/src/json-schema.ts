import { z } from 'zod';
import { CurriculumSchema } from './schema.ts';

/**
 * 由 zod 定义生成 JSON Schema，保证 Schema 文件和 TypeScript 类型出自同一份定义。
 * 只校验单个字段；唯一、引用、编号连续这类跨字段规则 JSON Schema 表达不了，由 validateCurriculum 负责。
 */
export function buildJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(CurriculumSchema, { target: 'draft-2020-12' });
}
