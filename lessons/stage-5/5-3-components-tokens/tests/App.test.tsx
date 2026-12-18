import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  act,
  cleanup,
  fireEvent,
  isInaccessible,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, test, vi } from 'vitest';
import type * as ActionButtonModule from '../solution/src/ActionButton.tsx';
import type * as AppModule from '../solution/src/App.tsx';
import type * as IconButtonModule from '../solution/src/IconButton.tsx';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;
const { ActionButton } = (await import(
  join(target, 'src', 'ActionButton.tsx')
)) as typeof ActionButtonModule;
const { IconButton } = (await import(
  join(target, 'src', 'IconButton.tsx')
)) as typeof IconButtonModule;

const stylesheet = document.createElement('style');

beforeAll(() => {
  // 将演示用的本地样式载入 jsdom，按实际级联检查计算后的样式。
  stylesheet.textContent = ['tokens.css', 'controls.css', 'focus.css', 'layout.css']
    .map((name) => readFileSync(join(target, 'src', name), 'utf8'))
    .join('\n');
  document.head.append(stylesheet);
});

afterAll(() => stylesheet.remove());
afterEach(cleanup);

function check(ok: boolean, issue: string, expected: string, actual: string) {
  if (!ok) throw new Error(`发生了什么：${issue}\n期望：${expected}\n实际：${actual}`);
}

function activeControl(): string {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement)
    return '焦点在页面上';
  return `焦点在 ${active.getAttribute('aria-label') || active.textContent?.trim() || active.tagName}`;
}

test('切换主题会改变当前工作台的配色，保留已有页面状态', async () => {
  const user = userEvent.setup();
  render(
    <>
      <App />
      <App />
    </>,
  );
  const [first, second] = screen.getAllByRole('main');
  if (!first || !second)
    throw new Error(
      '发生了什么：找不到工作台\n期望：渲染两份工作台用于检查主题作用域\n实际：工作台数量不足',
    );

  const before = getComputedStyle(first).backgroundColor;
  const secondBefore = getComputedStyle(second).backgroundColor;
  const themeButton = within(first).getByRole('button', { name: '深色主题' });
  const disclosure = within(first).getByRole('button', { expanded: false });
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

test('主按钮和次按钮在浅色及深色主题下使用不同的底色', async () => {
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

test('普通操作按钮在表单中默认不提交，显式提交仍有效', async () => {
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

test('真正不可用的操作不会被点击，Tab 会跳过它', async () => {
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

test('忙碌按钮保留焦点和名称，阻止鼠标与键盘再次提交', async () => {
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

test('同一个原生按钮支持 Enter 和空格激活', async () => {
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

test('图标按钮以传入的动作作为可访问名称，隐藏装饰图标', async () => {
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

function hasColor(color: string): boolean {
  // jsdom 将透明 RGB 写成 rgba(..., 0)，其他颜色函数保留 / 0。
  return Boolean(color) && color !== 'transparent' && !/(?:^rgba\(.*?,|\/)\s*0\s*\)$/.test(color);
}

function surroundingColor(button: HTMLElement): string {
  for (let ancestor = button.parentElement; ancestor; ancestor = ancestor.parentElement) {
    const color = getComputedStyle(ancestor).backgroundColor;
    if (hasColor(color)) return color;
  }
  return '';
}

function readRings(button: HTMLElement) {
  const style = getComputedStyle(button);
  const { boxShadow, outlineColor, outlineOffset, outlineStyle, outlineWidth } = style;
  const surface = surroundingColor(button);
  const rings = new Map<string, string>();
  const outlineBackdrop = Number.parseFloat(outlineOffset) < 0 ? style.backgroundColor : surface;
  if (
    Number.parseFloat(outlineWidth) > 0 &&
    outlineStyle !== 'none' &&
    outlineStyle !== 'hidden' &&
    hasColor(outlineColor) &&
    outlineColor !== outlineBackdrop
  ) {
    rings.set(
      `outline ${outlineWidth} ${outlineStyle} ${outlineColor} ${outlineOffset || '0'}`,
      outlineColor,
    );
  }

  // 计算后的阴影有显式颜色时将其放在首位，省略颜色时使用按钮的 color。
  // 只取无位移、无模糊、用 spread 围住按钮的层。
  // 颜色函数内也有逗号，只按函数外的逗号拆分多层阴影。
  for (const layer of boxShadow.split(/,(?![^()]*\))/)) {
    const parts = layer.match(/\S+\([^()]*\)|\S+/g) ?? [];
    const paint = parts[0]?.endsWith('px') ? undefined : parts.shift();
    const [x, y, blur, spread, inset] = parts;
    const color = !paint || paint === 'currentcolor' ? style.color : paint;
    if (
      hasColor(color) &&
      color !== (inset === 'inset' ? style.backgroundColor : surface) &&
      [x, y, blur].every((length) => Number.parseFloat(length ?? '') === 0) &&
      Number.parseFloat(spread ?? '') > 0
    ) {
      rings.set(`shadow ${color} ${spread} ${inset ?? ''}`, color);
    }
  }

  return {
    rings,
    detail: `outline=${outlineWidth} ${outlineStyle} ${outlineColor}，offset=${outlineOffset || '0'}，box-shadow=${boxShadow}，color=${style.color}`,
  };
}

test('键盘焦点落到两类按钮时都有随主题变化的可见焦点环', async () => {
  const user = userEvent.setup();
  render(<App />);
  const themeButton = screen.getByRole('button', { name: '深色主题' });
  // 名称单独判题，这里用展开状态定位课内图标按钮。
  const icon = screen.getByRole('button', { expanded: false });
  const buttons = [
    { button: themeButton, name: '文字按钮“深色主题”' },
    { button: icon, name: '图标按钮“制度出处”' },
  ];
  const readTheme = async (theme: string) => {
    const rings = [];
    for (const { button, name } of buttons) {
      const before = readRings(button);
      await user.tab();
      check(
        document.activeElement === button,
        `${theme}主题下按 Tab`,
        `焦点位于${name}`,
        activeControl(),
      );
      const focused = readRings(button);
      const addedColors = new Set<string>();
      for (const [ring, color] of focused.rings) {
        if (!before.rings.has(ring)) addedColors.add(color);
      }
      check(
        addedColors.size > 0,
        `${theme}主题下读取${name}的焦点环`,
        '焦点出现后有可见的轮廓或实边阴影环',
        `聚焦前 ${before.detail}，聚焦后 ${focused.detail}`,
      );
      rings.push({ name, colors: [...addedColors].sort().join(' / '), detail: focused.detail });
    }
    return rings;
  };

  const light = await readTheme('浅色');
  await user.tab({ shift: true });
  await user.keyboard('{Enter}');
  await user.tab({ shift: true });
  const dark = await readTheme('深色');
  for (const [index, previous] of light.entries()) {
    const current = dark[index];
    check(
      previous.colors !== current?.colors,
      `对比${previous.name}的浅色与深色焦点环`,
      '同一个按钮的焦点环颜色随主题变化',
      `浅色 ${previous.detail}，深色 ${current?.detail}`,
    );
  }
});

test('生成草稿期间无法确认，生成完成后可以本地确认', async () => {
  vi.useFakeTimers();
  try {
    render(<App />);
    const generate = screen.getByRole('button', { name: '生成草稿' });
    const confirm = screen.getByRole('button', { name: '确认草稿' });
    const status = screen.getByRole('status');

    fireEvent.click(generate);
    fireEvent.click(confirm);
    check(
      status.textContent === '正在生成草稿',
      '生成期间点击确认',
      '状态仍为正在生成草稿',
      status.textContent ?? '空',
    );

    await act(async () => {
      await vi.runAllTimersAsync();
    });
    check(
      status.textContent === '草稿已生成，等待确认',
      '本地任务完成',
      '草稿已生成，等待确认',
      status.textContent ?? '空',
    );
    fireEvent.click(confirm);
    check(
      status.textContent === '草稿已确认',
      '确认已生成的草稿',
      '草稿已确认',
      status.textContent ?? '空',
    );
  } finally {
    vi.useRealTimers();
  }
});
