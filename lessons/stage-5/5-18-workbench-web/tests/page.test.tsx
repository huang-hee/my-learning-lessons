import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';
import { check, forbidStorage, loadApp, test } from './support';

/** 测试库按角色找控件，换成页面上的叫法 */
const kinds: Record<string, string> = {
  button: '按钮',
  textbox: '输入框',
  heading: '标题',
  slider: '滑杆',
};
/**
 * 找不到控件时，测试库给的是英文，后面带整页结构，换成三段说明。
 * findBy 和 waitFor 会把换好的说明再传进来一次，原样放行。
 * 找到不止一个时，会先对每一个各调一次，不带说明，这时不用写什么。
 */
configure({
  getElementError(message) {
    const text = message ?? '';
    if (!text || text.includes('发生了什么：')) return new Error(text);
    const [first = ''] = text.split('\n');
    const [, role = '', name] = /role[ =]"(\w+)"(?: and name ["`](.+)["`])?/.exec(first) ?? [];
    const [, words] = /with the text: (.+?)(?:\. This could be|$)/.exec(first) ?? [];
    const wanted = role ? `${kinds[role] ?? role}「${name ?? ''}」` : `文字「${words ?? first}」`;
    const actual = first.startsWith('Found multiple') ? '找到不止一个' : '没有找到';
    return new Error(`发生了什么：在页面上找${wanted}。\n期望：正好有一个。\n实际：${actual}。`);
  },
});

/** 焦点在哪个控件上。控件消失以后，浏览器会把焦点放回 body */
const focused = () => {
  const element = document.activeElement;
  if (!element || element === document.body) return '页面开头';
  return element.getAttribute('aria-label') ?? element.textContent.trim().slice(0, 20);
};
const reportTitle = () => screen.queryByRole<HTMLInputElement>('textbox', { name: '报告标题' });
const questionBox = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: '核对问题' });
/** 会话列表里写着的那句，是这个会话还没改过的问题 */
const firstQuestion = (id: string) =>
  document.getElementById(`session-question-${id}`)?.textContent;
const status = () => document.querySelector('.run-status')?.textContent;
/** 打开或者刷新页面。浏览器里存着的东西还在，页面上和模块里的都从头开始 */
async function open(action: string) {
  cleanup();
  let result = '正常打开';
  try {
    const App = await loadApp();
    render(<App />);
  } catch (error) {
    result = `抛出 ${String(error)}`;
  }
  check(result, '正常打开', action);
}
/** 页面的用例要等几次答复，机器忙的时候会慢几倍，时限放到 20 秒 */
const pageTest = (name: string, work: () => Promise<void>) => test(name, work, 20);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

pageTest('整页走通提问、原文、批准、切换会话和回放', async () => {
  const user = userEvent.setup();
  await open('打开页面');
  await user.click(screen.getByRole('button', { name: '开始核对' }));
  await user.click(screen.getByRole('button', { name: '停止核对' }));
  check(
    !!screen.queryByRole('button', { name: '停止核对' }),
    false,
    '点击停止后保持停止，直到用户明确重新提问',
  );
  await user.click(screen.getByRole('button', { name: '开始核对' }));
  const citationButton = await screen.findByRole('button', { name: '查看原文' }, { timeout: 2500 });
  await user.click(citationButton);
  await screen.findByText('差旅与报销 🧳', { exact: false }, { timeout: 2500 });
  const title = screen.getByRole('textbox', { name: '报告标题' });
  await user.clear(title);
  await user.type(title, '财务通知 650');
  await user.click(screen.getByRole('button', { name: '批准并生成' }));
  await screen.findByText('财务通知 650');
  check(focused(), '已生成报告', '批准以后查看键盘焦点在哪');
  await user.click(screen.getByRole('button', { name: /高铁席别核对/ }));
  check(!!screen.queryByText('财务通知 650'), false, '切换会话以后查找上一会话报告');
  await user.click(screen.getByRole('button', { name: /差旅制度核对/ }));
  check(
    !!screen.queryByRole('heading', { name: '已核验的原文片段' }),
    false,
    '切回原会话时，已打开的原文面板保持清空',
  );
  await user.click(screen.getByRole('button', { name: '查看回放' }));
  check(!!screen.queryByRole('button', { name: '批准并生成' }), false, '进入回放后找审批入口');
  check(focused(), '回放位置', '进入回放后看焦点');
  const slider = screen.getByRole('slider', { name: '回放位置' });
  fireEvent.change(slider, { target: { value: '4' } });
  await screen.findByRole('heading', { name: '当时的审批参数' });
  check(!!screen.queryByText('财务通知 650'), false, '回到最初等待确认时检查后来报告');
  // 点一下空白处，焦点就在 body 上
  slider.blur();
  fireEvent.change(slider, { target: { value: '0' } });
  check(focused(), '页面开头', '点过空白处，再从等待确认拖回第 0 步。回放不移动焦点');
  await user.click(screen.getByRole('button', { name: '播放回放' }));
  await waitFor(
    () => check(Number((slider as HTMLInputElement).value) > 0, true, '播放后等待游标前进'),
    { timeout: 2500 },
  );
  await user.click(screen.getByRole('button', { name: '暂停回放' }));
  await user.click(screen.getByRole('button', { name: '返回实时' }));
  await screen.findByText('财务通知 650');
  check(focused(), '查看回放', '返回实时后看焦点');
});

pageTest('没写完的确认内容不会丢，决定以后才清掉', async () => {
  const user = userEvent.setup();
  await open('打开页面');
  await user.type(questionBox(), '？');
  const asked = questionBox().value;
  await user.click(screen.getByRole('button', { name: '开始核对' }));
  const title = await screen.findByRole('textbox', { name: '报告标题' }, { timeout: 2500 });
  await user.clear(title);
  await user.type(title, '改到一半');

  await user.click(screen.getByRole('button', { name: /高铁席别核对/ }));
  check(focused(), '高铁席别核对', '切换会话后看焦点');
  check(questionBox().value, firstQuestion('train'), '切到高铁会话后看问题框');
  await user.click(screen.getByRole('button', { name: /差旅制度核对/ }));
  check(reportTitle()?.value, '改到一半', '切到别的会话再切回来');
  check(questionBox().value, asked, '切回来以后看改过的问题');
  await user.click(screen.getByRole('button', { name: '查看回放' }));
  await user.click(screen.getByRole('button', { name: '返回实时' }));
  check(reportTitle()?.value, '改到一半', '看完回放返回实时');

  await open('刷新页面');
  check(reportTitle()?.value, '改到一半', '刷新页面后看改到一半的标题');
  check(questionBox().value, asked, '刷新页面后看改过的问题');

  await user.click(screen.getByRole('button', { name: '拒绝' }));
  // 提示怎么写都行，只看焦点在不在它上面
  const notice = document.querySelector('p.run-notice');
  const onNotice = notice !== null && document.activeElement === notice;
  check(onNotice ? '拒绝的提示' : focused(), '拒绝的提示', '拒绝以后查看键盘焦点在哪');
  const drafts = Object.keys(localStorage).filter((key) => key.includes('/approval/'));
  check(drafts, [], '拒绝以后找这次确认的草稿');
  await user.click(screen.getByRole('button', { name: '开始核对' }));
  await screen.findByRole('textbox', { name: '报告标题' }, { timeout: 2500 });
  check(reportTitle()?.value, '差旅制度核对', '重新核对后的报告标题');

  await user.type(reportTitle()!, '？');
  for (const key of Object.keys(localStorage).filter((item) =>
    item.startsWith('workbench:draft:'),
  )) {
    localStorage.setItem(key, '{"title":5}');
  }
  await open('存着的草稿都变成 {"title":5} 以后刷新页面');
  check(
    [reportTitle()?.value, questionBox().value],
    ['差旅制度核对', firstQuestion('lodging')],
    '草稿不合格时，看报告标题和问题框',
  );
  await user.click(screen.getByRole('button', { name: '停止核对' }));
  check(focused(), '开始核对', '等确认时点停止，按钮变成「开始核对」，焦点本来就在它上面');

  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('写满了', 'QuotaExceededError');
  });
  await user.type(questionBox(), '呢');
  check(questionBox().value, `${firstQuestion('lodging')}呢`, '存储写满以后继续改问题');
  full.mockRestore();

  history.replaceState(null, '', '/?session=lodging&run=run_missing&step=1');
  await open('打开别人发来的链接，里面的核对记录不在这个浏览器里');
  check(!!screen.queryByRole('slider'), false, '链接里的记录不在时，看最近一次有没有进入回放');

  forbidStorage();
  await open('浏览器完全禁止存储，取 localStorage 就会抛错，这时打开页面');
  check(status(), '待核对', '完全禁止存储时读不到以前的核对，看任务状态');
  check(!!screen.queryByText(/浏览器没有存下/), true, '完全禁止存储时找提示');
  await user.type(questionBox(), '呢');
  await user.click(screen.getByRole('button', { name: '开始核对' }));
  check(status(), '核对中', '完全禁止存储时改问题、开始核对，看任务状态');
});
