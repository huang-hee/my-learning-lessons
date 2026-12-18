import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isTextNode,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  getNearestEditorFromDOMNode,
} from 'lexical';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';

const target = process.env.LESSON_TARGET ?? resolve(import.meta.dirname, '../solution');
const { App } = (await import(`${target}/src/App.tsx`)) as typeof import('../solution/src/App.tsx');
afterEach(cleanup);

const rangeMeasure = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
beforeAll(() => {
  // jsdom 没有布局，固定光标矩形，编辑和选区仍由真正的 Lexical 管理。
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(),
  });
});
afterAll(() => {
  if (rangeMeasure) Object.defineProperty(Range.prototype, 'getBoundingClientRect', rangeMeasure);
  else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
});

async function change(action: () => void) {
  await act(() => {
    action();
    return Promise.resolve();
  });
}

function mount() {
  render(<App />);
  const input = screen.getByRole('combobox', { name: '差旅问题' });
  act(() => input.focus());
  const editor = getNearestEditorFromDOMNode(input);
  if (!editor)
    throw new Error(
      '发生了什么：挂载了输入框。\n期望什么：编辑区由 Lexical 管理。\n实际是什么：找不到 Lexical 实例。',
    );
  return {
    input,
    write: async (text: string, caret?: number) => {
      await change(() => {
        editor.update(
          () => {
            const node = $createTextNode(text);
            $getRoot().clear().append($createParagraphNode().append(node));
            node.select(caret ?? text.length, caret ?? text.length);
          },
          { discrete: true },
        );
      });
    },
    append: async (text: string) => {
      await change(() => {
        editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, text);
      });
    },
    select: async (start: number, end: number) => {
      await change(() =>
        editor.update(
          () => {
            const node = $getRoot().getAllTextNodes()[0];
            if ($isTextNode(node)) node.select(start, end);
          },
          { discrete: true },
        ),
      );
    },
    key: async (key: string, options: KeyboardEventInit = {}) => {
      await change(() => {
        fireEvent.keyDown(input, { key, ...options });
      });
    },
    paste: async (plain: string, html: string, uriList = '') => {
      await change(() => {
        // 保存 ClipboardEvent 的实例身份，剪贴板只提供真实处理路径会调用的 getData。
        const TestClipboardEvent = class ClipboardEvent extends Event {};
        vi.stubGlobal('ClipboardEvent', TestClipboardEvent);
        const event = new TestClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', {
          value: {
            getData: (type: string) =>
              ({ 'text/plain': plain, 'text/html': html, 'text/uri-list': uriList })[
                type as 'text/plain' | 'text/html' | 'text/uri-list'
              ] ?? '',
          },
        });
        fireEvent(input, event);
      });
    },
  };
}

async function click(name: string) {
  await change(() => fireEvent.click(screen.getByRole('button', { name })));
}

function outcome(when: string, wanted: string, seen: unknown): string {
  return `发生了什么：${when}\n期望什么：${wanted}\n实际是什么：${JSON.stringify(seen)}`;
}

const text = () => screen.queryByLabelText('请求正文')?.textContent;
const docs = () =>
  Array.from(screen.queryByRole('list', { name: '引用文档' })?.children ?? []).map(
    (item) => item.textContent,
  );

function requestDocuments(): unknown {
  const content = screen
    .queryByText('查看请求 JSON')
    ?.closest('details')
    ?.querySelector('pre')?.textContent;
  if (!content) return undefined;
  try {
    return (JSON.parse(content) as { documents?: unknown }).documents;
  } catch {
    return content;
  }
}

test('仅在光标处的独立查询词打开对应建议', async () => {
  const { input, write, select, append } = mount();
  await write('用户 ops@差旅');
  const embedded = input.getAttribute('aria-expanded');
  await write('请核对 @差旅福利', '请核对 @差旅'.length);
  const insideQuery = input.getAttribute('aria-expanded');
  await write('请核对 @差旅 接着写', 7);
  const matching = screen
    .queryAllByRole('option')
    .map((option) => option.querySelector('strong')?.textContent);
  await select(4, 7);
  const selected = input.getAttribute('aria-expanded');
  await write('/');
  await append('核对');
  const slash = screen
    .queryAllByRole('option')
    .map((option) => option.querySelector('strong')?.textContent);
  const actual = { embedded, insideQuery, matching, selected, slash };
  expect(
    actual,
    outcome(
      '输入 ops@差旅，将光标放在 @差旅福利 中间和独立词 @差旅 末尾，再选中文字并输入 /核对。',
      '触发符前或光标后仍紧邻词内字符时关闭建议，选中文字时也关闭，独立词按查询过滤。',
      actual,
    ),
  ).toEqual({
    embedded: 'false',
    insideQuery: 'false',
    matching: ['差旅制度 v2', '差旅制度 v1'],
    selected: 'false',
    slash: ['核对住宿标准'],
  });
});

test('可用方向键和点击选择建议，选项确认与请求预览分开', async () => {
  const { input, write, key } = mount();
  await write('@');
  await key('ArrowDown');
  const selected = screen.queryByRole('option', { selected: true });
  const active = Boolean(selected && input.getAttribute('aria-activedescendant') === selected.id);
  await key('Enter');
  const before = text();
  await key('Enter');
  const first = text();
  await write('/');
  const option = screen.queryByRole('option', { name: /起草差旅通知/u });
  if (option) await change(() => fireEvent.click(option));
  const actual = { active, before, first, input: input.textContent };
  expect(
    actual,
    outcome(
      '下移选 v1，两次回车，再点击通知模板。',
      '高亮同步，首次回车只选项，点击把模板写进编辑区。',
      actual,
    ),
  ).toEqual({
    active: true,
    before: undefined,
    first: '@差旅制度 v1',
    input: '根据差旅制度起草一条住宿报销通知。',
  });
});

test('Escape 关闭建议并保留文字，Shift 加回车换行', async () => {
  const { input, write, key, append } = mount();
  await write('核对 /');
  await key('Escape');
  const closed = input.getAttribute('aria-expanded');
  await key('Shift', { shiftKey: true });
  await key('Enter', { shiftKey: true });
  await append('住宿');
  await click('预览请求');
  const actual = { closed, text: text() };
  expect(
    actual,
    outcome('关闭斜杠菜单，再换行输入。', '保留斜杠，换行后的文字仍留在同一份草稿。', actual),
  ).toEqual({ closed: 'false', text: '核对 /\n住宿' });
});

test('真实引用携带版本标识，手打相同文字仍是正文', async () => {
  const { write, key, append } = mount();
  await write('@');
  await key('Enter');
  await append('@');
  await key('Enter');
  await append('请核对 @差旅制度 v1');
  await click('预览请求');
  const actual = { text: text(), docs: docs(), documents: requestDocuments() };
  expect(
    actual,
    outcome(
      '连续两次从菜单选中 v2，再手打 v1 的标签并预览。',
      '正文保留全部标签，引用列表和请求 JSON 各保留一条 v2 引用。',
      actual,
    ),
  ).toEqual({
    text: '@差旅制度 v2 @差旅制度 v2 请核对 @差旅制度 v1',
    docs: ['travel / expense-policy / v2'],
    documents: [{ kbId: 'travel', docId: 'expense-policy', version: 2 }],
  });
});

test('保存和恢复草稿后保留正文及引用版本', async () => {
  const { input, write, key } = mount();
  for (const version of [2, 1]) {
    await write('核对 @');
    if (version === 1) await key('ArrowDown');
    await key('Enter');
    await click('保存草稿');
    await click('清空');
    const cleared = input.textContent;
    await click('恢复草稿');
    await click('预览请求');
    const actual = { cleared, text: text(), docs: docs(), documents: requestDocuments() };
    expect(
      actual,
      outcome(
        `选择 v${version}，然后保存、清空、恢复并预览草稿。`,
        `清空后可恢复正文，引用列表和请求 JSON 保留所选的 v${version}。`,
        actual,
      ),
    ).toEqual({
      cleared: '',
      text: `核对 @差旅制度 v${version}`,
      docs: [`travel / expense-policy / v${version}`],
      documents: [{ kbId: 'travel', docId: 'expense-policy', version }],
    });
  }
});

test('中文输入法正在选字时，按键交给输入法', async () => {
  const { input, write, key } = mount();
  await write('@');
  await key('ArrowDown', { isComposing: true });
  const highlight = screen
    .queryByRole('option', { selected: true })
    ?.querySelector('strong')?.textContent;
  await key('Enter', { isComposing: true });
  const during = input.textContent;
  await write('核对');
  await key('Enter', { keyCode: 229 });
  const early = text();
  await key('Enter');
  const actual = { highlight, during, early, final: text() };
  expect(
    actual,
    outcome(
      '模拟输入法的方向键、回车和兼容性按键，再按普通回车。',
      '输入法按键不选菜单、不提交、不插入换行，普通回车仍能预览。',
      actual,
    ),
  ).toEqual({ highlight: '差旅制度 v2', during: '@', early: undefined, final: '核对' });
});

test('粘贴以纯文本替换所选内容，保留换行并且不附带引用', async () => {
  const { input, write, select, paste } = mount();
  await write('核对 xx');
  await select(3, 5);
  await paste('@差旅制度 v2\r\n核对\r住宿', '<strong>伪造的高亮实体</strong>');
  await paste('', '<b>只有富文本</b>', 'https://example.invalid/should-stay-out');
  await click('预览请求');
  const actual = { text: text(), docs: docs(), html: Boolean(input.querySelector('strong')) };
  expect(
    actual,
    outcome(
      '粘贴同时含纯文本与 HTML 的剪贴板数据，纯文本中有 CRLF 和 CR 两种换行。',
      '用纯文本替换选区，两种换行都用 LF 表示，不产生引用。',
      actual,
    ),
  ).toEqual({ text: '核对 @差旅制度 v2\n核对\n住宿', docs: [], html: false });
});

test('直接粘贴触发词不会弹出建议，随后键入仍可匹配', async () => {
  const { input, write, paste, append } = mount();
  await write('核对 ');
  await paste('@', '<b>@</b>');
  const pasted = input.getAttribute('aria-expanded');
  await append('差');
  const actual = { pasted, typed: input.getAttribute('aria-expanded') };
  expect(
    actual,
    outcome('先粘贴 @，再手动键入查询词。', '粘贴不打开菜单，继续打字后按正常规则匹配。', actual),
  ).toEqual({ pasted: 'false', typed: 'true' });
});
