import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import type * as GreetModule from '../solution/src/greet.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { greet } = (await import(join(target, 'src', 'greet.ts'))) as typeof GreetModule;

/**
 * 把字符串显示成带引号的转义形式：换行、制表符写成 \n、\t，全角空格等看不出来的空白写成 \u3000 这样的编码，
 * 判题输出里一眼能看出多了什么。
 */
function show(text: string): string {
  return JSON.stringify(text).replace(
    /[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** 比较 greet 的返回值，不一致时按「说明、期望、实际」三段抛出，期望和实际都用转义形式显示 */
function expectGreeting(name: string, expected: string, message: string): void {
  const actual = greet(name);
  if (actual !== expected) {
    throw new Error(`${message}\n期望：${show(expected)}\n实际：${show(actual)}`);
  }
}

test('返回「你好，名字！」形式的问候语', () => {
  for (const name of ['小明', 'Ada']) {
    expectGreeting(name, `你好，${name}！`, `greet(${show(name)}) 应该把名字放进「你好，……！」里`);
  }
});

test('名字首尾的空白会去掉，中间的空格保留', () => {
  // 全角空格（U+3000）是中文输入法里常见的空白
  const cases: [string, string][] = [
    ['  小明  ', '小明'],
    ['\t小明\n', '小明'],
    ['　小明', '小明'],
    [' Ada Lovelace ', 'Ada Lovelace'],
  ];
  for (const [name, cleaned] of cases) {
    expectGreeting(
      name,
      `你好，${cleaned}！`,
      `greet(${show(name)}) 应该先去掉名字首尾的空白（空格、制表符、换行、全角空格），名字中间的空格不动`,
    );
  }
});

test('名字为空或只有空白时，用「同学」代替', () => {
  for (const name of ['', '   ', '　\n']) {
    expectGreeting(
      name,
      '你好，同学！',
      `greet(${show(name)}) 没有可用的名字，应该称呼「同学」；只有空白也算没有名字`,
    );
  }
});
