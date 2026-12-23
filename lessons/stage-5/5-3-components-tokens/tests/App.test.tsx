import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  act,
  cleanup,
  configure,
  isInaccessible,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, test, vi } from 'vitest';
import type * as ActionButtonModule from '../solution/src/ActionButton.tsx';
import type * as AppModule from '../solution/src/App.tsx';
import type * as DialogModule from '../solution/src/Dialog.tsx';
import type * as IconButtonModule from '../solution/src/IconButton.tsx';
import type * as MenuModule from '../solution/src/Menu.tsx';
import type * as TabsModule from '../solution/src/Tabs.tsx';
import type * as TextFieldModule from '../solution/src/TextField.tsx';
import type * as ToastModule from '../solution/src/Toast.tsx';
import type * as TokenCheckModule from '../solution/src/token-check.ts';
import type * as TooltipModule from '../solution/src/Tooltip.tsx';
import { backdropOf, contrast, findRing, readColor, readRings } from './color-support.ts';
import { installDialog, isBlocked, pressTab, settle } from './dialog-support.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const load = (name: string): Promise<unknown> => import(join(target, 'src', name));

const { App } = (await load('App.tsx')) as typeof AppModule;
const { ActionButton } = (await load('ActionButton.tsx')) as typeof ActionButtonModule;
const { IconButton } = (await load('IconButton.tsx')) as typeof IconButtonModule;
const { TextField } = (await load('TextField.tsx')) as typeof TextFieldModule;
const { Dialog } = (await load('Dialog.tsx')) as typeof DialogModule;
const { Tooltip } = (await load('Tooltip.tsx')) as typeof TooltipModule;
const { ToastProvider, useToast } = (await load('Toast.tsx')) as typeof ToastModule;
const { Tabs, TabList, Tab, TabPanel } = (await load('Tabs.tsx')) as typeof TabsModule;
const { Menu } = (await load('Menu.tsx')) as typeof MenuModule;
const { contrastRatio, findTokenProblems } = (await load(
  'token-check.ts',
)) as typeof TokenCheckModule;

const stylesheet = document.createElement('style');
let uninstallDialog = () => {};

const explain = (message: string) => {
  const [first = ''] = message.split('\n');
  const [, role, name] = /role "(\w+)" and name [`"](.+)[`"]$/.exec(first) ?? [];
  return role ? `没有找到名称是「${name}」的 ${role}` : first;
};

// Testing Library 找不到元素时会附上整页 HTML，换成三段说明
configure({
  getElementError: (message) =>
    new Error(`在页面上找元素\n期望：正好找到一个\n实际：${explain(message ?? '')}`),
});

beforeAll(() => {
  // 按 main.tsx 导入样式的顺序载入 jsdom，按实际级联检查计算后的样式
  const entry = readFileSync(join(target, 'src', 'main.tsx'), 'utf8');
  stylesheet.textContent = [...entry.matchAll(/^import\s+['"](\.[^'"]+\.css)['"]/gm)]
    .map((match) => join(target, 'src', match[1] ?? ''))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  document.head.append(stylesheet);
  uninstallDialog = installDialog();
  // jsdom 没有 matchMedia：按系统是浅色、没有打开任何偏好处理
  window.matchMedia = (media) =>
    Object.assign(new EventTarget(), { matches: false, media }) as unknown as MediaQueryList;
});

afterAll(() => {
  stylesheet.remove();
  uninstallDialog();
});
function reset() {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}
afterEach(reset);

/** 用假时钟推进时间。Testing Library 只认 jest 的假时钟，给它一个同名的入口，否则 user-event 会一直等 */
function setupFakeClock() {
  vi.useFakeTimers();
  vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  return userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
}

let lookAt = '';

interface Aspect {
  title: string;
  file: string;
  run: () => void | Promise<void>;
}

/** 一条要求里的一个侧面。file 是要改的文件，写进失败说明 */
const aspect = (title: string, file: string, run: Aspect['run']): Aspect => ({ title, file, run });

/** 每个侧面都从干净的页面开始，全部跑完再一起报告，说明里写清是哪几个侧面没满足 */
function requirement(name: string, ...aspects: Aspect[]) {
  test(name, { timeout: 30_000 }, async () => {
    const problems = new Map<string, string>();
    for (const { title, file, run } of aspects) {
      lookAt = file;
      try {
        await run();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const reason = message.includes('期望：')
          ? message
          : `运行到一半抛错（看 ${file}）\n期望：不抛错\n实际：抛出「${message.split('\n')[0]}」`;
        // 几个侧面卡在同一处时只说一次
        const [issue = ''] = reason.split('（看');
        const label = aspects.length > 1 ? `「${title}」没有满足：` : '';
        if (!problems.has(issue)) problems.set(issue, label + reason);
      }
      reset();
    }
    const [first, ...others] = problems.values();
    if (first === undefined) return;
    // 第一处分成说明、期望、实际三段，其余的各写一行
    const more = others.map((problem) => `另外，${problem.replaceAll('\n', '；')}`);
    throw new Error([first, ...more].join('\n'));
  });
}

function check(ok: boolean, issue: string, expected: string, actual: string) {
  if (!ok) {
    throw new Error(`${issue}（看 ${lookAt}）\n期望：${expected}\n实际：${actual}`);
  }
}

function nameOf(element: Element | null): string {
  if (!element || element === document.body) return '页面上（没有控件拿到焦点）';
  const text = element.getAttribute('aria-label') ?? element.textContent?.trim();
  const label = text || (element as HTMLInputElement).labels?.[0]?.textContent;
  return `「${label || element.getAttribute('role') || element.tagName.toLowerCase()}」`;
}

/** 当前的焦点。用 aria-activedescendant 的写法里，真正的焦点在外层，指向的那一项才是用户感觉到的焦点 */
function focusedElement(): Element | null {
  const id = document.activeElement?.getAttribute('aria-activedescendant');
  return (id && document.getElementById(id)) || document.activeElement;
}

const activeControl = () => `焦点在${nameOf(focusedElement())}`;
const isFocused = (element: Element | null | undefined) => element === focusedElement();

/** 按角色和名称找元素，找不到时说清楚页面上有哪些 */
function find(role: string, name: string, doing: string, scope: HTMLElement = document.body) {
  const found = within(scope).queryAllByRole(role, { name });
  const others = within(scope)
    .queryAllByRole(role)
    .map((element) => nameOf(element));
  check(
    found.length === 1,
    `${doing}，按角色和名称找${roleNames[role] ?? role}「${name}」`,
    '正好找到一个',
    found.length > 1
      ? `找到 ${found.length} 个`
      : `没有找到，这类角色现在有：${others.join('、') || '一个也没有'}`,
  );
  return found[0]!;
}

const roleNames: Record<string, string> = {
  button: '按钮',
  dialog: '对话框',
  menu: '菜单',
  menuitem: '菜单项',
  tab: '标签',
  tablist: '标签列表',
  tabpanel: '标签页内容',
  textbox: '输入框',
};

const formula = aspect('对比度公式', 'src/token-check.ts', () => {
  // 期望值来自公式本身：黑白是 21，相同颜色是 1，其余几对覆盖线性段和幂函数段
  const samples: [string, string][] = [
    ['#000000', '#ffffff'],
    ['#336699', '#336699'],
    ['#767676', '#ffffff'],
    ['#006653', '#f3f6f7'],
    ['#0a0a0a', '#000000'],
    ['#ff0000', '#0000ff'],
  ];
  for (const [first, second] of samples) {
    const expected = contrast(readColor(first), readColor(second));
    for (const [front, back] of [
      [first, second],
      [second, first],
    ] as const) {
      const actual: unknown = contrastRatio(front, back);
      check(
        typeof actual === 'number' && Math.abs(actual - expected) < 0.005,
        `计算 ${front} 和 ${back} 的对比度`,
        expected.toFixed(2),
        typeof actual === 'number' ? actual.toFixed(2) : String(actual),
      );
    }
  }
});

const tokens = aspect('令牌引用', 'src/token-check.ts', () => {
  const files = [
    {
      name: 'tokens.css',
      css: [
        ':root {',
        '  --blue-700: #1d4ed8;',
        '}',
        '',
        "[data-theme='light'] {",
        '  --link: var(--blue-700);',
        '  --hint: #555555;',
        '}',
        '',
        "[data-theme='dark'] {",
        '  --link: #93c5fd;',
        '}',
      ].join('\n'),
    },
    {
      name: 'badge.css',
      css: [
        '/* --not-used 只在注释里 */',
        '.badge {',
        '  --badge-line: var(--link);',
        '  color: var(--link-text);',
        '  border: 1px solid var(--badge-line);',
        '  background: var(--badge-bg, #ffffff);',
        '}',
      ].join('\n'),
    },
  ];
  const describe = (list: { file: string; line: number; token: string }[]) =>
    list
      .map(({ file, line, token }) => `${file}:${line} ${token}`)
      .sort()
      .join('；') || '没有报出问题';
  const found = findTokenProblems(files);
  check(Array.isArray(found), '检查两个样式文件', '返回一个数组', `返回了 ${typeof found}`);
  check(
    describe(found) === 'badge.css:4 --link-text；tokens.css:7 --hint',
    '检查两个样式文件：badge.css 第 4 行引用了不存在的 --link-text，tokens.css 第 7 行的 --hint 在 dark 主题里没有定义',
    'badge.css:4 --link-text；tokens.css:7 --hint',
    describe(found),
  );
  const fixed = files.map(({ name, css }) => ({
    name,
    css: css.replace('--link-text', '--link').replace('#93c5fd;', '#93c5fd;\n  --hint: #aaaaaa;'),
  }));
  check(
    findTokenProblems(fixed).length === 0,
    '把两处都改对以后再检查',
    '没有报出问题',
    describe(findTokenProblems(fixed)),
  );
});

const switchTheme = aspect('切换主题', 'src/tokens.css', async () => {
  const user = userEvent.setup();
  render(
    <>
      <App />
      <App />
    </>,
  );
  const [first, second] = screen.getAllByRole('main');
  if (!first || !second)
    throw new Error('找不到工作台\n期望：渲染两份工作台用于检查主题作用域\n实际：工作台数量不足');

  const before = getComputedStyle(first).backgroundColor;
  const secondBefore = getComputedStyle(second).backgroundColor;
  const themeButton = within(first).getByRole('button', { name: '深色主题' });
  const disclosure = first.querySelector<HTMLElement>('button[aria-controls][aria-expanded]')!;
  // 图标按钮仍在练习的第三步完成，提前展开出处不依赖它有没有名称。
  await user.click(disclosure);
  await user.click(themeButton);

  const after = getComputedStyle(first).backgroundColor;
  const secondAfter = getComputedStyle(second).backgroundColor;
  check(
    before !== after && secondBefore === secondAfter,
    '切换主题',
    '当前背景改变，旁边工作台保持原色',
    `当前 ${before} → ${after}，旁边 ${secondBefore} → ${secondAfter}`,
  );
  check(
    themeButton.getAttribute('aria-pressed') === 'true' &&
      within(first).queryByText('expense-policy')?.closest('[hidden]') === null,
    '主题切换后查看控件',
    '深色按钮处于按下状态，出处仍展开',
    `aria-pressed=${themeButton.getAttribute('aria-pressed')}，出处展开=${within(first).queryByText('expense-policy')?.closest('[hidden]') === null}`,
  );
  await user.click(themeButton);
  check(
    getComputedStyle(first).backgroundColor === before,
    '切回浅色主题',
    before,
    getComputedStyle(first).backgroundColor,
  );
});

/** 页面上看得见的每段文字，连同它的颜色和背后的颜色 */
function readTexts(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: { text: string; ratio: number; detail: string }[] = [];
  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement;
    const text = walker.currentNode.textContent?.trim();
    if (!parent || !text || isInaccessible(parent)) continue;
    // 不可用的控件不受 1.4.3 约束
    if (parent.closest(':disabled, [aria-disabled="true"]')) continue;
    const { color } = getComputedStyle(parent);
    const back = backdropOf(parent);
    const ratio = contrast(readColor(color), back);
    texts.push({ text, ratio, detail: `文字 ${color}，底色 rgb(${back.slice(0, 3).join(', ')})` });
  }
  return texts;
}

const setTheme = async (user: ReturnType<typeof userEvent.setup>, dark: boolean) => {
  const button = find('button', '深色主题', '打开页面后');
  if ((button.getAttribute('aria-pressed') === 'true') !== dark) await user.click(button);
};

const texts = aspect('文字对比度', 'src/tokens.css', async () => {
  const user = userEvent.setup();
  render(<App />);
  const input = document.querySelector('form input');
  const form = input?.closest('form');
  // 提交空表单，让错误提示也显示出来
  if (form)
    act(() => void form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  let paper = '';
  for (const dark of [false, true]) {
    await setTheme(user, dark);
    const theme = dark ? '深色' : '浅色';
    const texts = readTexts(screen.getByRole('main'));
    const [worst] = texts.sort((left, right) => left.ratio - right.ratio);
    check(
      (worst?.ratio ?? 0) >= 4.5,
      `${theme}主题下计算每处文字和底色的对比度，最低的是「${worst?.text}」`,
      '不低于 4.5:1',
      worst ? `${worst.ratio.toFixed(2)}:1（${worst.detail}）` : '页面上没有文字',
    );
    const current = getComputedStyle(screen.getByRole('main')).backgroundColor;
    check(current !== paper, '切换到深色主题', '页面底色改变', `底色一直是 ${current}`);
    paper = current;
  }
});

const variants = aspect('主次按钮的底色', 'src/controls.css', async () => {
  const user = userEvent.setup();
  render(<App />);
  const primary = screen.getByRole('button', { name: '生成草稿' });
  const secondary = screen.getByRole('button', { name: '深色主题' });
  const colors = () => [
    getComputedStyle(primary).backgroundColor,
    getComputedStyle(secondary).backgroundColor,
  ];
  const light = colors();
  await user.click(secondary);
  const dark = colors();

  check(
    light[0] !== light[1] && dark[0] !== dark[1],
    '对比两种按钮',
    '每套主题里的主、次按钮底色不同',
    `浅色 ${light.join(' / ')}，深色 ${dark.join(' / ')}`,
  );
  check(
    light[0] !== dark[0] && light[1] !== dark[1],
    '切换按钮主题',
    '两个变体都随主题变化',
    `浅色 ${light.join(' / ')}，深色 ${dark.join(' / ')}`,
  );
});

const noSubmit = aspect('默认不提交', 'src/ActionButton.tsx', async () => {
  const user = userEvent.setup();
  const submit = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => event.preventDefault());
  render(
    <form onSubmit={submit}>
      <ActionButton>预览</ActionButton>
      <ActionButton type="submit">提交</ActionButton>
    </form>,
  );
  await user.click(screen.getByRole('button', { name: '预览' }));
  check(
    submit.mock.calls.length === 0,
    '点击普通按钮',
    '表单提交 0 次',
    `表单提交 ${submit.mock.calls.length} 次`,
  );
  await user.click(screen.getByRole('button', { name: '提交' }));
  check(
    submit.mock.calls.length === 1,
    '点击显式提交按钮',
    '表单提交 1 次',
    `表单提交 ${submit.mock.calls.length} 次`,
  );
});

const disabled = aspect('不可用时跳过', 'src/ActionButton.tsx', async () => {
  const user = userEvent.setup();
  const activate = vi.fn();
  render(
    <>
      <ActionButton disabled onClick={activate}>
        确认
      </ActionButton>
      <ActionButton>下一项</ActionButton>
    </>,
  );
  const disabled = screen.getByRole('button', { name: '确认' });
  await user.tab();
  const skipped = document.activeElement === screen.getByRole('button', { name: '下一项' });
  const reached = document.activeElement?.textContent;
  await user.click(disabled);
  check(
    activate.mock.calls.length === 0 && skipped,
    '尝试操作不可用按钮',
    '调用次数为 0，Tab 焦点在下一项',
    `调用 ${activate.mock.calls.length} 次，Tab 到了 ${reached}`,
  );
});

const busy = aspect('忙碌', 'src/ActionButton.tsx', async () => {
  const user = userEvent.setup();
  const activate = vi.fn();
  const submit = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => event.preventDefault());
  const form = (busy: boolean) => (
    <form onSubmit={submit}>
      <ActionButton busy={busy} type="submit" onClick={activate}>
        生成
      </ActionButton>
      <ActionButton>下一项</ActionButton>
    </form>
  );
  const view = render(form(false));

  await user.tab();
  view.rerender(form(true));
  const active = document.activeElement;
  const control = screen.queryByRole('button', { name: '生成' });
  check(
    control === active &&
      control?.getAttribute('aria-busy') === 'true' &&
      control.getAttribute('aria-disabled') === 'true',
    '按钮从可用变为忙碌',
    '同一个具名按钮仍有焦点，声明忙碌且不可用',
    `${activeControl()}，忙碌 ${control?.getAttribute('aria-busy')}，不可用 ${control?.getAttribute('aria-disabled')}`,
  );
  if (!control) return;
  // 键盘从已持有的焦点发起；鼠标在最后验证，避免点击本身重新聚焦掩盖问题。
  await user.keyboard('{Enter}[Space]');
  await user.click(control);
  check(
    activate.mock.calls.length === 0 && submit.mock.calls.length === 0,
    '忙碌时按 Enter、空格并点击',
    '操作回调和表单提交各 0 次',
    `回调 ${activate.mock.calls.length} 次，提交 ${submit.mock.calls.length} 次`,
  );
  await user.tab();
  await user.tab({ shift: true });
  check(
    document.activeElement === control,
    'Tab 导航回到忙碌控件',
    '仍能聚焦生成按钮',
    activeControl(),
  );

  view.rerender(form(false));
  await user.keyboard('{Enter}');
  check(
    activate.mock.calls.length === 1 && submit.mock.calls.length === 1,
    '忙碌结束后再次操作',
    '回调和表单提交各执行 1 次',
    `回调 ${activate.mock.calls.length} 次，提交 ${submit.mock.calls.length} 次`,
  );
});

const activate = aspect('键盘激活', 'src/ActionButton.tsx', async () => {
  const user = userEvent.setup();
  const activate = vi.fn();
  render(<ActionButton onClick={activate}>操作</ActionButton>);
  const button = screen.getByRole('button', { name: '操作' });
  await user.tab();
  await user.keyboard('{Enter}');
  check(
    document.activeElement === button && activate.mock.calls.length === 1,
    '按 Tab 后按 Enter',
    '操作按钮获得焦点并执行 1 次',
    `焦点在 ${document.activeElement?.textContent}，执行 ${activate.mock.calls.length} 次`,
  );
  await user.keyboard('[Space]');
  check(
    activate.mock.calls.length === 2,
    '再按空格',
    '累计执行 2 次',
    `执行 ${activate.mock.calls.length} 次`,
  );
});

const iconButton = aspect('图标按钮', 'src/IconButton.tsx', async () => {
  const user = userEvent.setup();
  const activate = vi.fn();
  const fixture = render(
    <IconButton
      label="展开附件"
      icon={
        <svg role="img" aria-label="纸张">
          <path d="M0 0h8v8z" />
        </svg>
      }
      onClick={activate}
    />,
  );
  const button = screen.queryByRole('button', { name: '展开附件' });
  check(
    button !== null && screen.queryByRole('img', { name: '纸张' }) === null,
    '按语义查找图标按钮',
    '找到“展开附件”，装饰图标不单独暴露',
    `动作名可查找=${button !== null}，纸张图标可查找=${screen.queryByRole('img', { name: '纸张' }) !== null}`,
  );
  await user.tab();
  await user.keyboard('[Space]');
  check(
    activate.mock.calls.length === 1,
    '从键盘按下图标按钮',
    '附件操作执行 1 次',
    `操作执行 ${activate.mock.calls.length} 次`,
  );

  fixture.unmount();
  render(<App />);
  const disclosure = screen.queryByRole('button', { name: '制度出处' });
  check(
    disclosure !== null,
    '在工作台按名称查找出处按钮',
    '可以找到名为“制度出处”的按钮',
    '找不到名为“制度出处”的按钮',
  );
  if (!disclosure) return;
  for (const [index, expanded] of [false, true, false].entries()) {
    if (index > 0) await user.click(disclosure);
    const controls = disclosure.getAttribute('aria-controls');
    const source = controls ? document.getElementById(controls) : null;
    const containsSource = source !== null && within(source).queryByText('expense-policy') !== null;
    const visible = source !== null && !isInaccessible(source);
    const reported = disclosure.getAttribute('aria-expanded');
    check(
      containsSource && visible === expanded && reported === String(expanded),
      `检查${expanded ? '展开' : '收起'}的制度出处`,
      `aria-controls 指向出处区域，aria-expanded=${expanded}，区域${expanded ? '可见' : '隐藏'}`,
      `aria-controls=${controls}，指向出处区域=${containsSource}，aria-expanded=${reported}，区域可见=${visible}`,
    );
  }
});

const textField = aspect('输入框', 'src/TextField.tsx', async () => {
  const user = userEvent.setup();
  function Fixture({ error }: { error?: string }) {
    const input = useRef<HTMLInputElement>(null);
    return (
      <>
        <p id="outer-note">只填一个</p>
        <TextField
          ref={input}
          label="部门编号"
          hint="写在工牌背面"
          error={error}
          aria-describedby="outer-note"
          defaultValue="A1"
        />
        <button onClick={() => input.current?.focus()}>回到输入框</button>
      </>
    );
  }
  const view = render(<Fixture />);
  const input = find('textbox', '部门编号', '渲染 TextField') as HTMLInputElement;
  const description = () =>
    (input.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .map((id) => (id ? document.getElementById(id)?.textContent : ''))
      .filter(Boolean)
      .join('，') || '没有';
  check(
    description().includes('写在工牌背面') &&
      description().includes('只填一个') &&
      input.getAttribute('aria-invalid') !== 'true',
    '没有错误时，读输入框关联的说明',
    '包含 hint「写在工牌背面」和调用者自己关联的「只填一个」，没有标成填错',
    `关联的说明：${description()}，aria-invalid=${input.getAttribute('aria-invalid')}`,
  );
  await user.type(input, '7');
  view.rerender(<Fixture error="编号是 4 位" />);
  check(
    input.getAttribute('aria-invalid') === 'true' &&
      description().includes('编号是 4 位') &&
      description().includes('写在工牌背面'),
    '传入 error「编号是 4 位」以后',
    'aria-invalid 是 true，关联的说明里有错误提示，原来的说明还在',
    `aria-invalid=${input.getAttribute('aria-invalid')}，关联的说明：${description()}`,
  );
  await user.click(find('button', '回到输入框', '渲染 TextField'));
  check(
    isFocused(input) && input.value === 'A17',
    '用传给 TextField 的 ref 调用 focus()',
    '焦点到了输入框，输入过的内容还在',
    `${activeControl()}，内容是「${input.value}」`,
  );
});

const confirm = aspect('页面上的确认流程', 'src/ActionButton.tsx 和 src/Dialog.tsx', async () => {
  const user = setupFakeClock();
  render(<App />);
  const input = document.querySelector<HTMLInputElement>('form input');
  if (input) await user.type(input, 'finance@example.com');
  const generate = find('button', '生成草稿', '打开页面后');
  const confirm = find('button', '确认草稿', '打开页面后');
  const message = () =>
    ['正在生成草稿', '草稿已生成，等待确认', '草稿已确认'].find((text) =>
      screen.queryByText(text),
    ) ?? '等待生成草稿';
  const expectMessage = (issue: string, expected: string) =>
    check(message() === expected, issue, `状态是「${expected}」`, `状态是「${message()}」`);

  await user.click(generate);
  await user.click(confirm);
  expectMessage('生成期间点「确认草稿」', '正在生成草稿');
  check(
    screen.queryByRole('button', { name: '确认发送' }) === null,
    '生成期间点「确认草稿」',
    '不打开确认对话框',
    '对话框打开了',
  );
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expectMessage('草稿生成完成', '草稿已生成，等待确认');
  await user.click(confirm);
  expectMessage('刚点「确认草稿」，还没有在对话框里确认', '草稿已生成，等待确认');
  await user.click(find('button', '确认发送', '点「确认草稿」以后'));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expectMessage('在对话框里点「确认发送」', '草稿已确认');
});

/** 一个打开按钮、一个对话框。opener 决定关闭后打开它的按钮变成什么样 */
function DialogFixture({
  onClose,
  opener = 'stay',
  initial = false,
}: {
  onClose?: () => void;
  /** 指定打开时先聚焦「留着」 */
  initial?: boolean;
  opener?: 'stay' | 'disabled' | 'removed';
}) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const fallback = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Dialog
        open={open}
        title="删除这条记录？"
        fallbackFocus={fallback}
        initialFocus={initial ? keep : undefined}
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
      >
        <input aria-label="删除原因" />
        <button ref={keep} onClick={() => setOpen(false)}>
          留着
        </button>
        <button
          onClick={() => {
            setOpen(false);
            setDone(true);
          }}
        >
          删除
        </button>
      </Dialog>
      <button>前一个</button>
      {!(done && opener === 'removed') && (
        <button disabled={done && opener === 'disabled'} onClick={() => setOpen(true)}>
          打开
        </button>
      )}
      <button ref={fallback}>新建记录</button>
    </>
  );
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  const opener = find('button', '打开', '渲染带对话框的页面');
  act(() => opener.focus());
  await user.keyboard('{Enter}');
  return { opener, dialog: find('dialog', '删除这条记录？', '按 Enter 打开对话框以后') };
}

const trap = aspect('进入和留住焦点', 'src/Dialog.tsx', async () => {
  const user = userEvent.setup();
  const view = render(<DialogFixture />);
  check(
    screen.queryByRole('dialog') === null,
    '还没有打开对话框',
    '页面上没有对话框',
    '已经能找到对话框',
  );
  const { dialog } = await openDialog(user);
  check(
    dialog.contains(document.activeElement),
    '用键盘打开对话框',
    '焦点进入对话框',
    activeControl(),
  );
  for (const shift of [false, true]) {
    for (let times = 1; times <= 8; times++) {
      await pressTab(user, { shift });
      // 走到头时，浏览器会先把焦点交给地址栏、标签页这些自己的控件，页面上看到的就是 body
      const inside = dialog.contains(document.activeElement);
      check(
        inside || document.activeElement === document.body,
        `对话框打开时连按 ${times} 次 ${shift ? 'Shift+Tab' : 'Tab'}`,
        '焦点不落到后面的页面上',
        activeControl(),
      );
    }
  }
  check(
    isBlocked(screen.getByText('前一个')),
    '对话框打开时，用鼠标点后面的「前一个」',
    '点不到：用 showModal() 打开，或者给页面其余部分加 inert',
    '仍然能点',
  );
  view.unmount();

  render(<DialogFixture initial />);
  await openDialog(user);
  check(
    isFocused(screen.getByText('留着')),
    '用 initialFocus 指定「留着」，再打开对话框',
    '焦点在「留着」',
    activeControl(),
  );
});

const giveBack = aspect('归还焦点', 'src/Dialog.tsx', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<DialogFixture onClose={onClose} />);
  for (const way of ['按 Esc', '点「留着」']) {
    onClose.mockClear();
    const { opener, dialog } = await openDialog(user);
    if (way === '按 Esc') await user.keyboard('{Escape}');
    else await user.click(find('button', '留着', '对话框打开时', dialog));
    await settle();
    check(
      screen.queryByRole('dialog') === null,
      `${way}，关闭对话框`,
      '对话框从页面上消失',
      '对话框还在',
    );
    check(isFocused(opener), `${way}，关闭对话框`, '焦点回到「打开」按钮', activeControl());
    const expected = way === '按 Esc' ? 1 : 0;
    check(
      onClose.mock.calls.length === expected,
      way === '按 Esc' ? '按 Esc 关闭对话框' : '由外面把 open 改成 false',
      `调用 onClose ${expected} 次`,
      `调用 ${onClose.mock.calls.length} 次`,
    );
  }
});

const fallback = aspect('无法归还时的去处', 'src/Dialog.tsx', async () => {
  const user = userEvent.setup();
  for (const opener of ['disabled', 'removed'] as const) {
    const view = render(<DialogFixture opener={opener} />);
    const { dialog } = await openDialog(user);
    await user.click(find('button', '删除', '对话框打开时', dialog));
    await settle();
    check(
      isFocused(find('button', '新建记录', '关闭对话框以后')),
      `关闭对话框，同时「打开」按钮${opener === 'disabled' ? '变成不可用' : '从页面上消失'}`,
      '焦点在 fallbackFocus 指定的「新建记录」上',
      activeControl(),
    );
    view.unmount();
  }
});

/** 指针从一个元素移到另一个。事件里带上来源和去向，和浏览器一样，嵌套元素之间移动时外层不会收到离开 */
function movePointer(from: Element, to: Element) {
  for (const kind of ['pointer', 'mouse'] as const) {
    const Event = kind === 'pointer' ? PointerEvent : MouseEvent;
    const send = (type: string, target: Element, relatedTarget: Element, bubbles = true) =>
      act(() => void target.dispatchEvent(new Event(kind + type, { relatedTarget, bubbles })));
    send('out', from, to);
    for (let node: Element | null = from; node && !node.contains(to); node = node.parentElement) {
      send('leave', node, to, false);
    }
    send('over', to, from);
    for (let node: Element | null = to; node && !node.contains(from); node = node.parentElement) {
      send('enter', node, from, false);
    }
    send('move', to, from);
  }
}

const liveSelector =
  '[role="status"], [role="alert"], [role="log"], [aria-live="polite"], [aria-live="assertive"]';

const toast = aspect('消息', 'src/Toast.tsx', async () => {
  const user = setupFakeClock();
  function Trigger() {
    const notify = useToast();
    return <button onClick={() => notify('已经保存')}>保存</button>;
  }
  render(
    <ToastProvider duration={4000}>
      <Trigger />
    </ToastProvider>,
  );
  const regions = [...document.querySelectorAll(liveSelector)].filter(
    (region) => !isInaccessible(region),
  );
  check(
    regions.length > 0,
    '还没有消息时，找播报区域（role="status" 或 aria-live）',
    '页面上已经有一个空的播报区域',
    '没有找到',
  );
  const save = find('button', '保存', '渲染 ToastProvider');
  const shown = () => screen.queryByText('已经保存');
  await user.click(save);
  check(
    regions.some((region) => region.isConnected && region.contains(shown())),
    '调用 useToast 返回的函数显示「已经保存」',
    '消息出现在原来那个播报区域里',
    shown() ? '消息在别的地方' : '页面上没有这条消息',
  );
  check(
    shown()?.closest('[role="alert"], [aria-live="assertive"]') === null,
    '「已经保存」不紧急，看播报区域的角色',
    'role="status" 或 aria-live="polite"，等读屏念完再播报',
    '会打断正在念的内容',
  );
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  await pass(3000);
  check(shown() !== null, 'duration 是 4 秒，过了 3 秒', '消息还在', '消息已经消失');
  await user.hover(shown()!);
  await pass(10_000);
  check(shown() !== null, '指针停在消息上 10 秒', '消息还在', '消息已经消失');
  await user.unhover(shown()!);
  await pass(9000);
  check(shown() === null, '指针移开以后又过了 9 秒', '消息消失', '消息还在');

  await user.click(save);
  act(() => save.focus());
  const close = find('button', '关闭', '消息显示时');
  await user.tab();
  check(isFocused(close), '消息显示时按 Tab', '焦点到「关闭」按钮', activeControl());
  await user.keyboard('{Enter}');
  check(
    shown() === null && isFocused(save),
    '用键盘按下消息上的「关闭」',
    '消息消失，焦点回到之前的「保存」按钮',
    `消息${shown() ? '还在' : '消失'}，${activeControl()}`,
  );
});

function TabsFixture(props: { value?: string; onValueChange?: (value: string) => void }) {
  const tabs: ReactNode = (
    <>
      <TabList label="报告">
        <Tab value="summary">摘要</Tab>
        <Tab value="detail">明细</Tab>
        <Tab value="log">日志</Tab>
      </TabList>
      <TabPanel value="summary">合计 3 项</TabPanel>
      <TabPanel value="detail">
        <input aria-label="备注" />
      </TabPanel>
      <TabPanel value="log">没有日志</TabPanel>
    </>
  );
  return (
    <>
      <button>开头</button>
      {props.value === undefined ? (
        <Tabs defaultValue="summary" onValueChange={props.onValueChange}>
          {tabs}
        </Tabs>
      ) : (
        <Tabs value={props.value} onValueChange={props.onValueChange}>
          {tabs}
        </Tabs>
      )}
      <button>结尾</button>
    </>
  );
}

function expectTab(name: string, panelText: string, doing: string) {
  const selected = screen
    .queryAllByRole('tab')
    .filter((tab) => tab.getAttribute('aria-selected') === 'true');
  const panels = screen.queryAllByRole('tabpanel');
  const [panel] = panels;
  const linked = panel
    ? document.getElementById(panel.getAttribute('aria-labelledby') ?? '')
    : null;
  const input = panel?.querySelector('input')?.getAttribute('aria-label') ?? '';
  const content = `${panel?.textContent ?? ''}${input}`;
  check(
    selected.length === 1 &&
      selected[0]?.textContent === name &&
      panels.length === 1 &&
      content === panelText &&
      linked === selected[0],
    doing,
    `只有「${name}」是选中的（aria-selected），只显示它的内容「${panelText}」，内容用 aria-labelledby 指回这个标签`,
    `选中的是${selected.map(nameOf).join('、') || '（没有）'}，显示的内容是「${panels.map((item) => item.textContent).join('、')}${input}」，指回${linked ? nameOf(linked) : '（没有）'}`,
  );
}

const tabKeys = aspect('键盘操作', 'src/Tabs.tsx', async () => {
  const user = userEvent.setup();
  render(<TabsFixture />);
  find('tablist', '报告', '打开页面后');
  expectTab('摘要', '合计 3 项', '刚打开页面');
  await user.tab();
  await user.tab();
  check(
    isFocused(find('tab', '摘要', '打开页面后')),
    '从标签页前面的按钮按一次 Tab',
    '焦点到选中的「摘要」',
    activeControl(),
  );
  await user.tab();
  check(
    document.activeElement?.closest('[role="tablist"]') === null,
    '焦点在「摘要」标签时按 Tab',
    '焦点离开这组标签',
    activeControl(),
  );
  await user.tab({ shift: true });
  const steps: [string, string, string, string][] = [
    ['{ArrowRight}', '右方向键', '明细', '备注'],
    ['{ArrowRight}', '右方向键', '日志', '没有日志'],
    ['{ArrowRight}', '右方向键', '摘要', '合计 3 项'],
    ['{ArrowLeft}', '左方向键', '日志', '没有日志'],
    ['{Home}', 'Home', '摘要', '合计 3 项'],
    ['{End}', 'End', '日志', '没有日志'],
  ];
  for (const [key, label, name, content] of steps) {
    const from = nameOf(focusedElement());
    await user.keyboard(key);
    // 手动激活的写法：焦点先移动，再按空格选中
    const moved = find('tab', name, `在${from}上按${label}`);
    check(isFocused(moved), `在${from}上按${label}`, `焦点到「${name}」`, activeControl());
    if (moved.getAttribute('aria-selected') !== 'true') await user.keyboard('[Space]');
    expectTab(name, content, `在${from}上按${label}`);
  }
  await user.tab();
  const inTabs = () => document.activeElement?.closest('[role="tablist"]') !== null;
  check(!inTabs(), '在「日志」标签上按 Tab', '焦点离开这组标签', activeControl());
  await user.tab({ shift: true });
  check(
    isFocused(find('tab', '日志', '打开页面后')),
    '再按 Shift+Tab 回来',
    '焦点回到选中的「日志」',
    activeControl(),
  );
});

const tabControl = aspect('自己记住和外部控制', 'src/Tabs.tsx', async () => {
  const user = userEvent.setup();
  const changed = vi.fn();
  const own = render(<TabsFixture onValueChange={changed} />);
  await user.click(find('tab', '明细', '打开页面后'));
  expectTab('明细', '备注', '只传 defaultValue，点「明细」');
  check(
    changed.mock.calls.length === 1 && changed.mock.calls[0]?.[0] === 'detail',
    '点「明细」时的 onValueChange',
    '调用 1 次，参数是 detail',
    `调用 ${changed.mock.calls.length} 次，参数是 ${changed.mock.calls.map(([value]) => String(value)).join('、')}`,
  );
  await user.type(find('textbox', '备注', '切到「明细」后'), '待查');
  await user.click(find('tab', '摘要', '打开页面后'));
  await user.click(find('tab', '明细', '打开页面后'));
  const note = find('textbox', '备注', '切回「明细」后') as HTMLInputElement;
  check(
    note.value === '待查',
    '在「明细」里填了字，切走再切回来',
    '填的「待查」还在',
    `内容是「${note.value}」`,
  );
  own.unmount();

  changed.mockClear();
  const view = render(<TabsFixture value="summary" onValueChange={changed} />);
  await user.click(find('tab', '日志', '打开页面后'));
  expectTab('摘要', '合计 3 项', '外部一直传 value="summary"，点「日志」');
  check(
    changed.mock.calls.at(-1)?.[0] === 'log',
    '外部控制时点「日志」',
    'onValueChange 收到 log，由外部决定要不要切换',
    changed.mock.calls.length ? `收到 ${String(changed.mock.calls.at(-1)?.[0])}` : '没有调用',
  );
  view.rerender(<TabsFixture value="log" onValueChange={changed} />);
  expectTab('日志', '没有日志', '外部把 value 改成 log');
});

const menuKeys = aspect('打开和移动', 'src/Menu.tsx', async () => {
  const user = userEvent.setup();
  const items = ['改名', '移动', '归档'].map((label) => ({ label, onSelect: () => {} }));
  render(
    <>
      <Menu label="操作" items={items} />
      <button>后一个</button>
    </>,
  );
  const trigger = find('button', '操作', '渲染 Menu');
  const expectClosed = (doing: string) =>
    check(
      screen.queryByRole('menu') === null && trigger.getAttribute('aria-expanded') === 'false',
      doing,
      '菜单收起，按钮的 aria-expanded 是 false',
      `${screen.queryByRole('menu') ? '菜单还在' : '菜单收起'}，aria-expanded=${trigger.getAttribute('aria-expanded')}`,
    );
  expectClosed('刚打开页面');
  await user.tab();
  await user.keyboard('{Enter}');
  find('menu', '操作', '在按钮上按 Enter 以后');
  check(
    trigger.getAttribute('aria-expanded') === 'true' &&
      ['menu', 'true'].includes(trigger.getAttribute('aria-haspopup') ?? ''),
    '菜单打开时读按钮的状态',
    'aria-haspopup 是 menu，aria-expanded 是 true',
    `aria-haspopup=${trigger.getAttribute('aria-haspopup')}，aria-expanded=${trigger.getAttribute('aria-expanded')}`,
  );
  const expectItem = (name: string, doing: string) =>
    check(isFocused(find('menuitem', name, doing)), doing, `焦点在「${name}」`, activeControl());
  expectItem('改名', '在按钮上按 Enter 打开菜单');
  for (const [key, label, name] of [
    ['{ArrowDown}', '下方向键', '移动'],
    ['{ArrowDown}', '下方向键', '归档'],
    ['{ArrowDown}', '下方向键', '改名'],
    ['{ArrowUp}', '上方向键', '归档'],
    ['{Home}', 'Home', '改名'],
    ['{End}', 'End', '归档'],
  ] as const) {
    const from = nameOf(focusedElement());
    await user.keyboard(key);
    expectItem(name, `在${from}上按${label}`);
  }
  await user.keyboard('{Escape}');
  expectClosed('菜单打开时按 Esc');
  check(isFocused(trigger), '菜单打开时按 Esc', '焦点回到「操作」按钮', activeControl());

  await user.keyboard('{Enter}');
  await user.tab();
  expectClosed('菜单打开时按 Tab');
  check(
    isFocused(find('button', '后一个', '收起菜单后')),
    '菜单打开时按 Tab',
    '菜单收起，焦点到菜单按钮后面的「后一个」',
    activeControl(),
  );
  await user.click(trigger);
  await user.click(document.body);
  expectClosed('菜单打开时点页面别处');
});

const menuSelect = aspect('选中菜单项', 'src/Menu.tsx', async () => {
  const user = userEvent.setup();
  const calls: string[] = [];
  render(
    <Menu
      label="操作"
      items={[
        { label: '改名', onSelect: () => calls.push(`改名，当时${activeControl()}`) },
        { label: '删除', disabled: true, onSelect: () => calls.push('删除') },
      ]}
    />,
  );
  const trigger = find('button', '操作', '渲染 Menu');
  for (const way of ['Enter', '空格', '鼠标']) {
    calls.length = 0;
    await user.click(trigger);
    const item = find('menuitem', '改名', '打开菜单后');
    if (way === '鼠标') await user.click(item);
    else await user.keyboard(way === 'Enter' ? '{Enter}' : '[Space]');
    check(
      calls.length === 1 && screen.queryByRole('menu') === null && isFocused(trigger),
      `用 ${way} 选中「改名」`,
      '回调执行 1 次，菜单收起，焦点回到「操作」按钮',
      `回调执行 ${calls.length} 次，${screen.queryByRole('menu') ? '菜单还在' : '菜单收起'}，${activeControl()}`,
    );
    check(
      calls[0] === '改名，当时焦点在「操作」',
      `用${way}选中「改名」，看回调执行时的焦点`,
      '菜单已经把焦点还给「操作」按钮，回调里打开的对话框才知道该还给谁',
      calls[0] ?? '回调没有执行',
    );
  }
  calls.length = 0;
  await user.click(trigger);
  const disabled = find('menuitem', '删除', '打开菜单后');
  await user.keyboard('{ArrowDown}');
  check(isFocused(disabled), '按下方向键', '焦点能到不可用的「删除」', activeControl());
  await user.keyboard('{Enter}');
  await user.click(disabled);
  check(
    calls.length === 0 && disabled.getAttribute('aria-disabled') === 'true',
    '对不可用的「删除」按 Enter 并点击',
    '回调不执行，aria-disabled 是 true',
    `执行了 ${calls.length} 次，aria-disabled=${disabled.getAttribute('aria-disabled')}`,
  );
});

// ---- 颜色和焦点环

/** 换上带 data-theme 的容器，和 App 里的一样 */
function Themed({ theme, children }: { theme: 'light' | 'dark'; children: ReactNode }) {
  return (
    <main className="workbench" data-theme={theme}>
      <section className="work-card">{children}</section>
    </main>
  );
}

const themes = [
  ['light', '浅色'],
  ['dark', '深色'],
] as const;

const buttonKinds = (
  <>
    <ActionButton>主按钮</ActionButton>
    <ActionButton variant="secondary">次按钮</ActionButton>
    <ActionButton variant="danger">危险按钮</ActionButton>
    <ActionButton variant="secondary" aria-pressed={true}>
      按下的开关
    </ActionButton>
  </>
);

/** 让一个元素处在悬停状态。jsdom 不会匹配 :hover，换成一个标记再算 */
function whileHovered<T>(element: Element, read: () => T): T {
  const css = stylesheet.textContent;
  stylesheet.textContent = css.replaceAll(':hover', '[data-hovered]');
  element.setAttribute('data-hovered', '');
  try {
    return read();
  } finally {
    element.removeAttribute('data-hovered');
    stylesheet.textContent = css;
  }
}

/** 一块区域里最看不清的文字 */
function checkTexts(root: HTMLElement, where: string) {
  const [worst] = readTexts(root).sort((left, right) => left.ratio - right.ratio);
  check(
    (worst?.ratio ?? 0) >= 4.5,
    `${where}，计算文字和底色的对比度，最低的是「${worst?.text ?? ''}」`,
    '不低于 4.5:1',
    worst ? `${worst.ratio.toFixed(2)}:1（${worst.detail}）` : '没有看得见的文字',
  );
}

const semantic = aspect('颜色取自语义令牌', 'src/controls.css 和 src/focus.css', () => {
  render(
    <Themed theme="light">
      {buttonKinds}
      <TextField label="编号" error="编号是 4 位" />
    </Themed>,
  );
  const root = screen.getByRole('main');
  const button = (name: string) => find('button', name, '渲染几种按钮');
  const input = root.querySelector('input')!;
  // 换掉一个语义令牌，用到它的地方就应该跟着变
  const uses: [string, string, Element, 'backgroundColor' | 'color' | 'borderTopColor'][] = [
    ['--action-bg', '主按钮的底色', button('主按钮'), 'backgroundColor'],
    ['--action-text', '主按钮的文字', button('主按钮'), 'color'],
    ['--danger-bg', '危险按钮的底色', button('危险按钮'), 'backgroundColor'],
    ['--danger-text', '危险按钮的文字', button('危险按钮'), 'color'],
    ['--field-line', '次按钮的边框', button('次按钮'), 'borderTopColor'],
    ['--error-text', '错误提示的文字', screen.getByText('编号是 4 位'), 'color'],
  ];
  for (const [token, name, element, property] of uses) {
    root.style.setProperty(token, '#123456');
    const actual = getComputedStyle(element)[property];
    root.style.removeProperty(token);
    check(
      actual === 'rgb(18, 52, 86)',
      `把语义令牌 ${token} 换成 #123456，看${name}`,
      '跟着变成 #123456',
      `是 ${actual}，没有引用这个令牌`,
    );
  }
  act(() => input.focus());
  root.style.setProperty('--focus-ring', '#123456');
  const { detail } = readRings(input);
  check(
    detail.includes('rgb(18, 52, 86)') || detail.includes('#123456'),
    '把语义令牌 --focus-ring 换成 #123456，看输入框的焦点环',
    '跟着变成 #123456',
    detail,
  );
});

const buttonTexts = aspect('按钮的文字和按下的样子', 'src/controls.css 和 src/tokens.css', () => {
  for (const [theme, label] of themes) {
    const view = render(<Themed theme={theme}>{buttonKinds}</Themed>);
    for (const button of screen.getAllByRole('button')) {
      const where = `${label}主题的${nameOf(button)}`;
      checkTexts(button, where);
      whileHovered(button, () => checkTexts(button, `${where}，指针停在上面时`));
    }
    const look = (name: string) => {
      const style = getComputedStyle(find('button', name, '渲染几种按钮'));
      const { backgroundColor, borderTopColor, borderTopWidth, boxShadow, color } = style;
      return [backgroundColor, borderTopColor, borderTopWidth, boxShadow, color].join(' / ');
    };
    check(
      look('次按钮') !== look('按下的开关'),
      `${label}主题下，比较 aria-pressed="true" 的按钮和没有按下的按钮`,
      '看得出按下了：底色、边框或文字不同',
      `两个一样：${look('次按钮')}`,
    );
    view.unmount();
  }
});

const rings = aspect(
  '边框和焦点环',
  'src/focus.css、src/controls.css 和 src/tokens.css',
  async () => {
    const user = userEvent.setup();
    render(<App />);
    for (const dark of [false, true]) {
      await setTheme(user, dark);
      const theme = dark ? '深色' : '浅色';
      act(() => (document.activeElement as HTMLElement | null)?.blur());
      const all = [...document.querySelectorAll('button, input, a[href], [tabindex]')];
      const before = new Map(all.map((control) => [control, readRings(control).rings]));
      const reached: Element[] = [];
      for (let times = 0; times < 30; times++) {
        await pressTab(user);
        const control = document.activeElement;
        if (!control || control === document.body || reached.includes(control)) break;
        reached.push(control);
        // 标签和标签页内容在选项卡那一条里看
        if (control.matches('[role="tab"], [role="tabpanel"]')) continue;
        const { ok, found } = findRing(control, before.get(control) ?? new Map());
        check(
          ok,
          `${theme}主题下用 Tab 聚焦${nameOf(control)}，计算焦点环和相邻底色的对比度`,
          '出现一圈不少于 2 像素、对比度不低于 3:1 的焦点环',
          found,
        );
      }
      const input = document.querySelector<HTMLElement>('form input');
      check(
        reached.length >= 4 && input !== null && reached.includes(input),
        `${theme}主题下反复按 Tab 走完整个页面`,
        '能到主题开关、图标按钮、输入框和「生成草稿」',
        `到过${reached.map(nameOf).join('、') || '（没有）'}`,
      );
      if (!input) continue;
      act(() => input.blur());
      const style = getComputedStyle(input);
      const ratio = contrast(
        readColor(style.borderTopColor || 'transparent'),
        backdropOf(input.parentElement),
      );
      check(
        ratio >= 3,
        `${theme}主题下计算输入框边框和卡片底色的对比度`,
        '不低于 3:1',
        `${ratio.toFixed(2)}:1（边框 ${style.borderTopColor}）`,
      );
    }
  },
);

const dialogLook = aspect(
  '对话框里看得清',
  'src/focus.css、src/controls.css 和 src/Dialog.tsx',
  async () => {
    const user = userEvent.setup();
    function Fixture({ theme }: { theme: 'light' | 'dark' }) {
      const [open, setOpen] = useState(false);
      return (
        <Themed theme={theme}>
          <button onClick={() => setOpen(true)}>打开</button>
          <Dialog open={open} title="删除这条记录？" onClose={() => setOpen(false)}>
            <p>删除以后不能恢复。</p>
            <ActionButton variant="secondary">留着</ActionButton>
            <ActionButton variant="danger">删除</ActionButton>
          </Dialog>
        </Themed>
      );
    }
    for (const [theme, label] of themes) {
      const view = render(<Fixture theme={theme} />);
      const { dialog } = await openDialog(user);
      checkTexts(dialog, `${label}主题下打开对话框`);
      for (const name of ['留着', '删除']) {
        const button = find('button', name, '对话框打开时', dialog);
        act(() => (document.activeElement as HTMLElement).blur());
        const { rings: before } = readRings(button);
        for (let times = 0; times < 6 && !isFocused(button); times++) await pressTab(user);
        const { ok, found } = findRing(button, before);
        check(
          isFocused(button) && ok,
          `${label}主题下用 Tab 聚焦对话框里的「${name}」`,
          '出现一圈不少于 2 像素、对比度不低于 3:1 的焦点环',
          isFocused(button) ? found : activeControl(),
        );
      }
      view.unmount();
    }
  },
);

// ---- 气泡

function TooltipFixture() {
  return (
    <>
      <Tooltip text="导出最近 30 天">
        <button>导出</button>
      </Tooltip>
      <button>别处</button>
    </>
  );
}

/** 过 1 秒再看气泡在不在。马上收起、晚一点再收起都可以，出现得晚一点也可以 */
async function expectBubble(expected: boolean, issue: string) {
  await act(() => vi.advanceTimersByTimeAsync(1000));
  const shown = screen
    .queryAllByRole('tooltip')
    .some((bubble) => bubble.textContent === '导出最近 30 天');
  check(
    shown === expected,
    issue,
    expected ? '气泡「导出最近 30 天」看得见，角色是 tooltip' : '气泡不显示',
    shown ? '气泡看得见' : '没有找到看得见的气泡',
  );
}

const tooltip = aspect('出现和说明', 'src/Tooltip.tsx', async () => {
  const user = setupFakeClock();
  render(<TooltipFixture />);
  const button = find('button', '导出', '渲染带气泡的按钮');
  await expectBubble(false, '刚打开页面');
  await user.tab();
  await expectBubble(true, '用 Tab 聚焦按钮');
  const described = (button.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .map((id) => (id ? document.getElementById(id)?.textContent : ''))
    .join('');
  check(
    described === '导出最近 30 天',
    '气泡显示时读按钮的 aria-describedby',
    '指向气泡，内容是「导出最近 30 天」',
    described ? `内容是「${described}」` : '没有关联任何内容',
  );
  await user.tab();
  await expectBubble(false, '焦点移到「别处」');
  await user.hover(button);
  await expectBubble(true, '指针移到按钮上');
  await user.hover(find('button', '别处', '渲染带气泡的按钮'));
  await expectBubble(false, '指针移开');
});

const dismiss = aspect('可关闭：按 Esc 收起', 'src/Tooltip.tsx', async () => {
  const user = setupFakeClock();
  render(<TooltipFixture />);
  const button = find('button', '导出', '渲染带气泡的按钮');
  const elsewhere = find('button', '别处', '渲染带气泡的按钮');
  await user.tab();
  await user.keyboard('{Escape}');
  await expectBubble(false, '焦点在按钮上，按 Esc');
  check(isFocused(button), '按 Esc 收起气泡', '焦点仍在「导出」按钮', activeControl());

  act(() => elsewhere.focus());
  await user.hover(button);
  await expectBubble(true, '焦点在「别处」，只把指针移到「导出」上');
  await user.keyboard('{Escape}');
  await expectBubble(false, '焦点在「别处」，气泡由悬停打开，按 Esc');
  check(isFocused(elsewhere), '按 Esc 收起气泡', '焦点仍在「别处」', activeControl());
  await user.unhover(button);
  await user.hover(button);
  await expectBubble(true, '收起以后把指针移开，再移回来');
});

const persist = aspect('可悬停、持续显示', 'src/Tooltip.tsx', async () => {
  const user = setupFakeClock();
  render(<TooltipFixture />);
  const button = find('button', '导出', '渲染带气泡的按钮');
  await user.hover(button);
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  await expectBubble(true, '指针停在按钮上 20 秒');
  const bubble = screen.queryByRole('tooltip');
  if (bubble) movePointer(button, bubble);
  await expectBubble(true, '指针从按钮移到气泡上');
  await user.hover(find('button', '别处', '渲染带气泡的按钮'));
  await expectBubble(false, '指针移开');

  await user.tab();
  check(isFocused(button), '按 Tab', '焦点到「导出」', activeControl());
  await user.hover(button);
  await user.unhover(button);
  await expectBubble(true, '按钮有焦点，指针移进来又移走');
  await user.hover(button);
  act(() => button.blur());
  await expectBubble(true, '指针停在按钮上，焦点离开了按钮');
  await user.unhover(button);
  await expectBubble(false, '指针和焦点都离开以后');
});

const tooltipLook = aspect('气泡文字看得清', 'src/tokens.css', async () => {
  setupFakeClock();
  for (const [theme, label] of themes) {
    const view = render(
      <Themed theme={theme}>
        <TooltipFixture />
      </Themed>,
    );
    act(() => find('button', '导出', '渲染带气泡的按钮').focus());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    const bubble = screen.queryByRole('tooltip');
    check(bubble !== null, '聚焦按钮', '气泡看得见', '没有找到看得见的气泡');
    if (bubble) checkTexts(bubble, `${label}主题下打开气泡`);
    view.unmount();
  }
});

// ---- 消息、选项卡和菜单看不看得清

const toastLook = aspect('消息看得清', 'src/focus.css 和 src/tokens.css', async () => {
  const user = userEvent.setup();
  function Trigger() {
    const notify = useToast();
    return <button onClick={() => notify('已经保存')}>保存</button>;
  }
  for (const [theme, label] of themes) {
    const view = render(
      <Themed theme={theme}>
        <ToastProvider>
          <Trigger />
        </ToastProvider>
      </Themed>,
    );
    await user.click(find('button', '保存', '渲染 ToastProvider'));
    const close = find('button', '关闭', '消息显示时');
    checkTexts(screen.getByText('已经保存'), `${label}主题下显示消息`);
    checkTexts(close, `${label}主题下显示消息`);
    const { rings: before } = readRings(close);
    for (let times = 0; times < 4 && !isFocused(close); times++) await user.tab();
    const { ok, found } = findRing(close, before);
    check(
      ok,
      `${label}主题下用 Tab 聚焦消息上的「关闭」`,
      '出现一圈不少于 2 像素、对比度不低于 3:1 的焦点环',
      found,
    );
    view.unmount();
  }
});

const tabRings = aspect('标签的焦点环', 'src/focus.css 和 src/Tabs.tsx', async () => {
  const user = userEvent.setup();
  for (const [theme, label] of themes) {
    const view = render(
      <Themed theme={theme}>
        <TabsFixture />
      </Themed>,
    );
    const tabs = screen.queryAllByRole('tab');
    const before = tabs.map((tab) => readRings(tab).rings);
    act(() => screen.getByText('开头').focus());
    await user.tab();
    for (const [index, tab] of tabs.entries()) {
      if (index > 0) await user.keyboard('{ArrowRight}');
      const { ok, found } = findRing(tab, before[index] ?? new Map());
      check(
        isFocused(tab) && ok,
        `${label}主题下用键盘聚焦标签${nameOf(tab)}`,
        '出现一圈不少于 2 像素、对比度不低于 3:1 的焦点环',
        isFocused(tab) ? found : activeControl(),
      );
    }
    check(tabs.length === 3, '按角色找标签', '3 个', `${tabs.length} 个`);
    view.unmount();
  }
});

const menuLook = aspect('菜单项看得清', 'src/focus.css 和 src/Menu.tsx', async () => {
  const user = userEvent.setup();
  const items = ['改名', '移动'].map((label) => ({ label, onSelect: () => {} }));
  for (const [theme, label] of themes) {
    const view = render(
      <Themed theme={theme}>
        <Menu label="操作" items={items} />
      </Themed>,
    );
    await user.click(find('button', '操作', '渲染 Menu'));
    checkTexts(find('menu', '操作', '打开菜单后'), `${label}主题下打开菜单`);
    const second = find('menuitem', '移动', '打开菜单后');
    const { rings: before } = readRings(second);
    await user.keyboard('{ArrowDown}');
    // 用 aria-activedescendant 时焦点在菜单容器上，环画在哪一个上都行
    const holder = document.activeElement ?? document.body;
    const item = findRing(second, before);
    const outer = holder === second ? item : findRing(holder, new Map());
    check(
      isFocused(second) && (item.ok || outer.ok),
      `${label}主题下用方向键移到「移动」`,
      '出现一圈不少于 2 像素、对比度不低于 3:1 的焦点环',
      isFocused(second) ? item.found : activeControl(),
    );
    view.unmount();
  }
});

// ---- 判题的 12 条要求

requirement('对比度按 WCAG 公式计算，和两种颜色的先后无关', formula);

requirement('引用没有定义的令牌，或只在一套主题里定义，都能报出文件、行号和令牌名', tokens);

requirement(
  '切换主题时配色改变、页面状态保留，两套主题里每处文字都不低于 4.5:1',
  switchTheme,
  texts,
);

requirement(
  '操作按钮默认不提交表单，不可用时 Tab 跳过，Enter 和空格都能激活',
  noSubmit,
  disabled,
  activate,
);

requirement('忙碌按钮保留焦点和名称，阻止鼠标与键盘再次提交', busy);

requirement('图标按钮和输入框有名称，说明和错误提示都关联到输入框', iconButton, textField);

requirement(
  '按钮和输入框的颜色取自语义令牌，文字、边框和焦点环都看得清',
  variants,
  semantic,
  buttonTexts,
  rings,
);

requirement(
  '对话框打开时焦点进入，不落到后面的页面，关闭后回到合适的控件',
  trap,
  giveBack,
  fallback,
  confirm,
  dialogLook,
);

requirement(
  '提示气泡能用 Esc 关掉，指针能移上去，悬停或聚焦期间一直显示',
  tooltip,
  dismiss,
  persist,
  tooltipLook,
);

requirement('消息写进一直在页面上的播报区域，停留时不消失，关闭后焦点不丢', toast, toastLook);

requirement(
  '选项卡整组只占一个 Tab 位，方向键切换，选中项能自己记住也能由外部控制',
  tabKeys,
  tabControl,
  tabRings,
);

requirement('菜单用方向键移动，选中后执行一次，收起后焦点回到按钮', menuKeys, menuSelect, menuLook);
