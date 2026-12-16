import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;

afterEach(() => {
  cleanup();
});

// 骨架用例：按课文的要求改写，用例名就是判题输出里的「要求」
test('页面显示课程标题', () => {
  render(<App />);
  expect(
    screen.queryByRole('heading', { name: '{{title}}' }),
    '页面上应该有写着课程标题的标题',
  ).not.toBeNull();
});
