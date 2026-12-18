import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';
import type * as IpcModule from '../solution/desktop/ipc.mjs';
import type * as PolicyModule from '../solution/desktop/policy.mjs';
import type * as AppModule from '../solution/src/App.tsx';
import type * as DeskModule from '../solution/src/policyDesk.ts';

const target = process.env.LESSON_TARGET ?? join(import.meta.dirname, '../solution');
const { default: App } = (await import(join(target, 'src/App.tsx'))) as typeof AppModule;
const { createPolicyReader } = (await import(
  join(target, 'desktop/policy.mjs')
)) as typeof PolicyModule;
const { registerPolicyRead } = (await import(join(target, 'desktop/ipc.mjs'))) as typeof IpcModule;
const { readLocalPolicy } = (await import(join(target, 'src/policyDesk.ts'))) as typeof DeskModule;
const sample = '住宿每晚最高报销 650 元。';
const approved = {
  ok: true as const,
  document: { id: 'expense-policy', kbId: 'travel', version: 2, text: sample },
};
const unknownDocument = { ok: false, code: 'UNKNOWN_DOCUMENT' } as const;

afterEach(() => cleanup());

function compare(actual: unknown, expected: unknown, action: string) {
  expect(
    actual,
    `发生了什么：${action}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual)}`,
  ).toEqual(expected);
}

test('按登记的文档 ID 读取临时文件并返回引用版本', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mll-policy-test-'));
  try {
    const file = join(directory, 'fixture.md');
    await writeFile(file, sample);
    const read = createPolicyReader(file);
    compare(await read('expense-policy'), approved, '从测试临时目录读取制度样本');
    await writeFile(file, '更新过的样本字节');
    compare(
      await read('expense-policy'),
      { ...approved, document: { ...approved.document, text: '更新过的样本字节' } },
      '再次读取同一文件，修改后的字节应出现在结果中',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('拒绝路径、未知文档和非字符串参数', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mll-policy-test-'));
  try {
    const file = join(directory, 'fixture.md');
    await writeFile(file, sample);
    const read = createPolicyReader(file);
    for (const input of [file, 'other-policy', { id: 'expense-policy' }, null]) {
      compare(await read(input), unknownDocument, '调用方没有提交登记的文档 ID');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('文件不可读时只返回通用错误码', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mll-policy-test-'));
  try {
    const read = createPolicyReader(join(directory, 'missing.md'));
    compare(
      await read('expense-policy'),
      { ok: false, code: 'READ_FAILED' },
      '已登记文档的文件不存在',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function setupHandler() {
  const pageUrl = 'file:///lesson/page/index.html';
  const owner = { mainFrame: { url: pageUrl } };
  type Listener = (event: IpcMainInvokeEvent, id: unknown) => unknown;
  const handle = vi.fn<(channel: string, handler: Listener) => void>();
  const read = vi.fn((id: unknown) =>
    Promise.resolve(id === 'expense-policy' ? approved : unknownDocument),
  );
  registerPolicyRead({ handle }, owner as Parameters<typeof registerPolicyRead>[1], pageUrl, read);
  return {
    owner,
    handle,
    read,
    invoke: (sender: object, senderFrame: object | null, documentId: string) => {
      const registration = handle.mock.calls.find(([channel]) => channel === 'policy:read');
      return registration?.[1]({ sender, senderFrame } as IpcMainInvokeEvent, documentId);
    },
  };
}

test('指定页面的主框架可通过固定通道读取制度', async () => {
  const { owner, handle, read, invoke } = setupHandler();
  compare(
    handle.mock.calls.map(([channel]) => channel),
    ['policy:read'],
    '主进程注册请求处理器',
  );
  compare(await invoke(owner, owner.mainFrame, 'expense-policy'), approved, '主页面请求已登记文档');
  compare(
    await invoke(owner, owner.mainFrame, 'unknown-policy'),
    unknownDocument,
    '同一个主页面通过 IPC 请求未登记文档',
  );
  compare(
    read.mock.calls,
    [['expense-policy'], ['unknown-policy']],
    'IPC 把每次请求的原始文档 ID 交给文件读取器',
  );
});

test('窗口、主框架或页面地址不匹配时拒绝 IPC', async () => {
  const { owner, read, invoke } = setupHandler();
  const forbidden = { ok: false, code: 'FORBIDDEN' };
  compare(await invoke({}, owner.mainFrame, 'expense-policy'), forbidden, '另一个窗口发起 IPC');
  compare(
    await invoke(owner, { ...owner.mainFrame }, 'expense-policy'),
    forbidden,
    '同一窗口的子框架报告同一地址',
  );
  compare(await invoke(owner, null, 'expense-policy'), forbidden, '发送框架不存在');
  owner.mainFrame.url = 'file:///lesson/page/index-other.html';
  compare(
    await invoke(owner, owner.mainFrame, 'expense-policy'),
    forbidden,
    '指定窗口显示的是另一个本地页面',
  );
  compare(read.mock.calls.length, 0, '所有被拒绝的调用都应在文件读取之前结束');
});

test('预加载仅暴露读制度能力且请求发送到固定通道', async () => {
  const script = await readFile(join(target, 'desktop/preload.cjs'), 'utf8');
  const expose = vi.fn<(key: string, value: { readPolicy?: (id: string) => unknown }) => void>();
  const invoke = vi.fn(() => Promise.resolve(approved));
  runInNewContext(script, {
    require: (moduleId: string) => {
      compare(moduleId, 'electron', '在沙箱预加载中加载模块');
      return { contextBridge: { exposeInMainWorld: expose }, ipcRenderer: { invoke } };
    },
  });
  compare(
    expose.mock.calls.map(([key]) => key),
    ['policyDesk'],
    '预加载给页面暴露的全局对象',
  );
  const desk = expose.mock.calls[0]?.[1];
  compare(Object.keys(desk ?? {}), ['readPolicy'], '全局对象暴露给页面的能力');
  compare(await desk?.readPolicy?.('expense-policy'), approved, '桥接把异步结果交还给页面');
  compare(invoke.mock.calls, [['policy:read', 'expense-policy']], '桥接发出的 IPC 请求');
});

test('页面展示制度原文，拒绝后清除旧结果', async () => {
  const pendingRequest = Promise.withResolvers<DeskModule.PolicyResult>();
  const readPolicy = vi
    .fn()
    .mockResolvedValueOnce(approved)
    .mockReturnValueOnce(pendingRequest.promise)
    .mockResolvedValueOnce(approved);
  vi.stubGlobal('policyDesk', { readPolicy });
  const user = userEvent.setup();
  render(<App />);
  const readButton = () => screen.getByRole('button', { name: '读取制度原文' });
  const unknownButton = () => screen.getByRole('button', { name: '请求未授权文档' });
  await user.click(readButton());
  compare(screen.queryByText(sample)?.textContent ?? null, sample, '页面收到本地制度样本');
  await user.click(unknownButton());
  compare(screen.queryByText(sample)?.textContent ?? null, null, '第二次请求还在等待时清除旧原文');
  compare(
    [readButton(), unknownButton()].map((button) => button.matches(':disabled')),
    [true, true],
    '第二次请求还在等待时，禁用两个请求按钮',
  );
  await act(async () => {
    pendingRequest.resolve(unknownDocument);
    await pendingRequest.promise;
  });
  compare(
    screen.getByRole('status').textContent,
    '已拒绝：只允许读取差旅制度样本。',
    '第二次请求需要显示拒绝原因',
  );
  compare(screen.queryByText(sample)?.textContent ?? null, null, '拒绝后清除上一次成功结果');
  await user.click(readButton());
  compare(screen.queryByText(sample)?.textContent ?? null, sample, '请求拒绝后仍可成功重读原文');
  compare(
    readPolicy.mock.calls,
    [['expense-policy'], ['unknown-policy'], ['expense-policy']],
    '按钮把文档 ID 送入桥接',
  );

  vi.stubGlobal('policyDesk', undefined);
  compare(
    await readLocalPolicy('expense-policy'),
    { ok: false, code: 'BRIDGE_MISSING' },
    '页面缺少桌面桥接',
  );

  vi.stubGlobal('policyDesk', {
    readPolicy: vi.fn().mockRejectedValue(new Error('教学桥接断开')),
  });
  compare(
    await readLocalPolicy('expense-policy').catch((error: unknown) => ({
      rejection: String(error),
    })),
    { ok: false, code: 'IPC_FAILED' },
    '桌面桥接异步拒绝，页面把异常转成通信错误码',
  );
});
