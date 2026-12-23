import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type * as Module from '../solution/src/index.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { greet } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

// 骨架用例：按课文的要求改写，用例名就是判题输出里的「要求」
test('greet 返回带名字的问候语', () => {
  expect(greet('小明'), 'greet 应该把名字放进问候语里').toBe('你好，小明');
  expect(greet('小红'), '换一个名字，问候语也要跟着变').toBe('你好，小红');
});
