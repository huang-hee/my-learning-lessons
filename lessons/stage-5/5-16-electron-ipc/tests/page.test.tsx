import { join } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type { Platform, Result } from '../solution/src/platform.ts';
import { compare, target } from './support.ts';

const { default: App } = (await import(join(target, 'src/App.tsx'))) as typeof AppModule;

afterEach(() => cleanup());

function fakePlatform() {
  const listeners = new Set<() => void>();
  const reads: {
    folderId: string;
    path: string;
    answer(result: Result<{ text: string }>): void;
  }[] = [];
  const picks: (string | null)[] = ['旧资料', '新资料'];
  const platform = {
    pickFolder: vi.fn((): ReturnType<Platform['pickFolder']> => {
      const name = picks.shift();
      if (!name) return Promise.resolve({ ok: false, code: 'CANCELED' });
      return Promise.resolve({ ok: true, folder: { folderId: `编号-${name}`, name } });
    }),
    forgetFolder: vi.fn(() => Promise.resolve({ ok: true as const })),
    readText: vi.fn(
      (folderId: string, path: string) =>
        new Promise<Result<{ text: string }>>((answer) => reads.push({ folderId, path, answer })),
    ),
    writeText: vi.fn((): Promise<Result> => Promise.resolve({ ok: true })),
    onFoldersRevoked: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    }),
  } satisfies Platform;
  return { platform, reads, listeners };
}

function openPage() {
  const { platform, reads, listeners } = fakePlatform();
  vi.stubGlobal('platform', platform);
  const user = userEvent.setup();
  const view = render(<App />);
  const click = (name: string) => user.click(screen.getByRole('button', { name }));
  const shown = (text: string) => screen.queryByText(text) !== null;
  const answer = async (index: number, result: Result<{ text: string }>) => {
    await act(async () => {
      reads[index]?.answer(result);
      await Promise.resolve();
    });
  };
  const statusOf = (name: string) => screen.getByRole('status', { name }).textContent;
  return { platform, reads, listeners, user, view, click, shown, answer, statusOf };
}

test('页面能选目录、读原文、存记录，换目录或撤销之后晚到的原文不再出现', async () => {
  const { platform, listeners, user, view, click, shown, answer } = openPage();
  await click('选择资料文件夹');
  compare(shown('旧资料'), true, '选中旧资料之后，页面上有没有显示文件夹的名字');
  await click('读取制度原文');
  compare(
    platform.readText.mock.calls,
    [['编号-旧资料', 'policies/expense-policy-v2.md']],
    '点「读取制度原文」，页面调用 platform.readText 的参数',
  );

  await click('选择资料文件夹');
  await answer(0, { ok: true, text: '旧资料里的原文' });
  compare(
    { 新资料: shown('新资料'), 旧原文: shown('旧资料里的原文') },
    { 新资料: true, 旧原文: false },
    '读旧资料的结果还没回来就换成新资料，然后旧结果才到，页面上显示了什么',
  );
  compare(
    platform.forgetFolder.mock.calls,
    [['编号-旧资料']],
    '换成新资料之后，页面有没有交还旧资料的授权',
  );

  await click('读取制度原文');
  await answer(1, { ok: true, text: '新资料里的原文' });
  compare(shown('新资料里的原文'), true, '读新资料，结果回来之后有没有显示原文');

  await user.type(screen.getByRole('textbox'), '核对过了');
  await click('保存核对记录');
  compare(
    platform.writeText.mock.calls,
    [['编号-新资料', 'notes/expense-policy.md', '核对过了']],
    '写好核对记录点保存，页面调用 platform.writeText 的参数',
  );
  compare(shown('新资料里的原文'), true, '保存核对记录之后，原文还在不在');

  await click('读取制度原文');
  act(() => listeners.forEach((listener) => listener()));
  await answer(2, { ok: true, text: '撤销之后才到的原文' });
  compare(
    { 文件夹: shown('新资料'), 原文: shown('撤销之后才到的原文') },
    { 文件夹: false, 原文: false },
    '读取途中用户在系统菜单里撤销了授权，然后结果才到，页面上还留着什么',
  );
  view.unmount();
  compare(listeners.size, 0, '页面卸载之后，还留在 onFoldersRevoked 里的回调个数');
});

test('撤销授权、取消选择、读取和保存失败时，页面留下的内容和提示都对得上', async () => {
  const { platform, user, click, shown, answer, statusOf } = openPage();

  await click('选择资料文件夹');
  await click('读取制度原文');
  const reading = statusOf('文件夹状态');
  await answer(0, { ok: true, text: '旧资料里的原文' });
  platform.pickFolder.mockResolvedValueOnce({ ok: false, code: 'CANCELED' });
  await click('选择资料文件夹');
  compare(
    { 文件夹: shown('旧资料'), 原文: shown('旧资料里的原文') },
    { 文件夹: true, 原文: true },
    '已经打开了旧资料的原文，再点「选择资料文件夹」然后取消，原来的内容还在不在',
  );
  compare(platform.forgetFolder.mock.calls, [], '取消选择之后，页面有没有把旧资料的授权交还');

  const failures = [];
  for (const [index, code] of ['NOT_FOUND', 'TOO_LARGE'].entries()) {
    await click('读取制度原文');
    await answer(index + 1, { ok: false, code });
    compare(shown('旧资料里的原文'), false, `重新读取失败（${code}）之后，旧原文还在不在`);
    failures.push(statusOf('文件夹状态'));
  }
  compare(
    {
      停在读取中: failures.includes(reading),
      两种原因说得一样: failures[0] === failures[1],
      没有提示: failures.includes(''),
    },
    { 停在读取中: false, 两种原因说得一样: false, 没有提示: false },
    `两次读取分别因为找不到文件、文件太大而失败，页面依次显示「${failures.join('」「')}」`,
  );

  await user.type(screen.getByRole('textbox'), '核对过了');
  await click('保存核对记录');
  const notes = [statusOf('保存结果')];
  for (const code of ['WRITE_DENIED', 'TOO_LARGE']) {
    platform.writeText.mockResolvedValueOnce({ ok: false, code });
    await click('保存核对记录');
    notes.push(statusOf('保存结果'));
  }
  compare(
    { 不同的提示: new Set(notes).size, 没有提示: notes.includes('') },
    { 不同的提示: 3, 没有提示: false },
    `三次保存分别是成功、用户不同意、内容太长，页面依次显示「${notes.join('」「')}」`,
  );

  await click('撤销授权');
  compare(shown('旧资料'), false, '点「撤销授权」之后，页面上还有没有旧资料');
  compare(
    platform.forgetFolder.mock.calls,
    [['编号-旧资料']],
    '点「撤销授权」之后，页面调用 platform.forgetFolder 的参数',
  );
});
