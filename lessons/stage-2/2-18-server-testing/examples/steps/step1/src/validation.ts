// 出自 2.8 校验与错误模型（lessons/stage-2/2-8-validation-errors/solution/src/validation.ts），
// 新增 Idempotency-Key 请求头的检查。
import { z } from 'zod';
import { invalidRequest } from './errors.ts';

// Zod 自带的报错是英文，换成中文。这是全局设置，整个进程只需要一次
z.config(z.locales.zhCN());

/** 请求体用严格模式：没声明的字段直接报错，不悄悄丢掉 */
export const titleBody = z.strictObject({ title: z.string() });

export const messageBody = z.strictObject({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});

/** 查询参数都是字符串，coerce 先转成数字再检查；多余的查询参数忽略 */
export const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.string().optional(),
});

/** 在边界上把 unknown 变成可信的类型；不合法时把所有出错的字段一次报出来 */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields = new Set<string>();
  const reasons: string[] = [];
  for (const issue of result.error.issues) {
    // 多余的字段报在 keys 里，path 是空的；整体不是对象时 path 也是空的，记成 body
    const names =
      issue.code === 'unrecognized_keys'
        ? issue.keys
        : [issue.path.length === 0 ? 'body' : String(issue.path[0])];
    for (const name of names) fields.add(name);
    reasons.push(`${names.join('、')}：${issue.message}`);
  }
  throw invalidRequest([...fields], `请求不合法。${reasons.join('；')}`);
}

/** Idempotency-Key 请求头：可以不带；带了就要是 1～255 个字符，同一个用户的同一个键只生效一次 */
export function idempotencyKey(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length < 1 || value.length > 255) {
    throw invalidRequest(['Idempotency-Key'], 'Idempotency-Key 要是 1～255 个字符');
  }
  return value;
}
