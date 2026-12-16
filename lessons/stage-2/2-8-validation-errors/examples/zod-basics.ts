// Zod 4 的 safeParse、严格模式、类型转换和报错结构。
// 运行：node examples/zod-basics.ts
import { z } from 'zod';

// region safe-parse
console.log('① safeParse 不抛错，返回 { success, data } 或 { success, error }');
const Message = z.object({ role: z.enum(['user', 'assistant']), content: z.string() });
const bad = Message.safeParse({ role: 'system', content: 42 });
if (!bad.success) {
  for (const issue of bad.error.issues) {
    console.log(`   path=${JSON.stringify(issue.path)} code=${issue.code} ${issue.message}`);
  }
}
// endregion safe-parse

// region strict
console.log('② 多余的字段：z.object 默认丢掉，z.strictObject 报错');
const input = { title: '周报', ownerId: 'user_bob' };
console.log('   z.object       →', z.object({ title: z.string() }).parse(input));
const strict = z.strictObject({ title: z.string() }).safeParse(input);
console.log('   z.strictObject →', strict.success ? strict.data : strict.error.issues);
// endregion strict

// region coerce
console.log('③ z.coerce.number() 先用 Number() 转，再检查');
const Limit = z.coerce.number().int().min(1).max(100);
for (const raw of ['5', 'abc', '2.5', '', ' 7 ', '0x10']) {
  const result = Limit.safeParse(raw);
  console.log(
    `   ${JSON.stringify(raw).padEnd(6)} → ${result.success ? result.data : `不通过：${result.error.issues[0]?.message}`}`,
  );
}
// endregion coerce

// region infer
console.log('④ 类型从 Schema 推出来：输入和输出可以不一样');
const Query = z.object({ limit: z.coerce.number().default(20) });
type QueryIn = z.input<typeof Query>; // { limit?: unknown }
type QueryOut = z.output<typeof Query>; // { limit: number }
const parsed: QueryOut = Query.parse({} satisfies QueryIn);
console.log('   Query.parse({}) →', parsed);
// endregion infer
