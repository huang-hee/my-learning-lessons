import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, configure, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type * as ListModule from '../solution/src/AttachmentList.tsx';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { AttachmentList } = (await import(
  join(target, 'src', 'AttachmentList.tsx')
)) as typeof ListModule;

// 查找失败时只保留断言本身的说明，不附带整页 DOM
configure({ getElementError: (message) => new Error(message ?? '') });

afterEach(() => {
  cleanup();
});

/** 列表里每一行的「文件名：备注」，按页面上的顺序 */
function rows(): string[] {
  const list = screen.getAllByRole('list').at(-1)!;
  return within(list)
    .queryAllByRole('listitem')
    .map((row) => {
      const name = row.querySelector('span')?.textContent ?? '';
      const note = within(row).getByRole<HTMLInputElement>('textbox').value;
      return `${name}：${note}`;
    });
}

/** 按实际出现的情况给出原因：备注全没了是 key 每次渲染都变，备注串了行是 key 认错了行 */
function why(actual: string[], misplaced: string): string {
  const allEmpty = actual.every((row) => row.endsWith('：'));
  return allEmpty
    ? '备注全被清空了：key 每次渲染都不一样（比如 Math.random() 或在渲染时生成 id），每一行都被当成新的、卸载重建。id 要在附件加入列表时生成一次'
    : misplaced;
}

/** 渲染列表，按顺序给每一行填上备注 */
async function renderWithNotes(names: string[], notes: string[]) {
  const user = userEvent.setup();
  render(<AttachmentList initialNames={names} />);
  const list = screen.getAllByRole('list').at(-1)!;
  const inputs = within(list).getAllByRole('textbox');
  for (const [index, note] of notes.entries()) await user.type(inputs[index]!, note);
  return user;
}

test('移除一行后，其余各行填好的备注还跟着自己的文件', async () => {
  const user = await renderWithNotes(
    ['需求.md', '截图.png', '日志.txt'],
    ['写清验收标准', '报错时的界面', '最近一小时'],
  );
  const first = screen.getAllByRole('listitem')[0]!;
  await user.click(within(first).getByRole('button', { name: '移除' }));

  const actual = rows();
  expect(
    actual,
    `移除第一行「需求.md」后，剩下两行的备注应该还是它们自己的。${why(actual, '备注串了行：key 用的是位置，React 把位置 0 的 state 留给了现在排在第一的文件。给每个附件一个固定的 id 当 key')}`,
  ).toEqual(['截图.png：报错时的界面', '日志.txt：最近一小时']);
});

test('在最前面加一行后，原有各行的备注不变，新的一行备注是空的', async () => {
  // 列表里已经有一个「截图.png」，再加一个同名的：文件名不能用来区分行
  const user = await renderWithNotes(['截图.png', '日志.txt'], ['报错时的界面', '最近一小时']);
  await user.type(screen.getByRole('textbox', { name: '文件名' }), '截图.png');
  await user.click(screen.getByRole('button', { name: '加到最前面' }));

  const actual = rows();
  expect(
    actual,
    `新加的「截图.png」应该在最前面、备注为空，原来两行的备注不动。${why(actual, '备注挪到了别的行：key 没能认出「还是那一行」，用位置或文件名当 key 都会这样')}`,
  ).toEqual(['截图.png：', '截图.png：报错时的界面', '日志.txt：最近一小时']);
});
