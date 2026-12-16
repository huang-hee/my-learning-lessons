import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import type * as PageModule from '../solution/src/SearchPage.tsx';
import type * as ProbeModule from '../solution/src/probe.ts';
import {
  installFakeSuggestionsApi,
  itemsFor,
  type FakeSuggestionsApi,
} from './fake-suggestions-api.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

// 判题看的是页面状态，waitFor 超时时只保留断言本身的说明，不附带整页 DOM
configure({ getElementError: (message) => new Error(message ?? '') });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** 列表此刻的样子，写成学习者看得懂的话 */
function label(query: string): string {
  return query === '' ? '热门搜索' : `「${query}」的建议`;
}

/** 元素或它的祖先被 display: none 藏起来了。Suspense 显示占位时，会这样藏起原来的内容 */
function isHidden(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (window.getComputedStyle(node).display === 'none') return true;
  }
  return false;
}

/** 页面上看得见的建议列表（被藏起来的不算） */
function visibleList(): HTMLElement | null {
  return (
    screen.queryAllByRole('list').find((list) => list.classList.contains('suggestions')) ?? null
  );
}

/** 列表此刻显示的是哪个关键词的结果：看列表文字，和假接口给每个关键词的建议对照 */
function listState(): string {
  const list = visibleList();
  if (!list) {
    return screen.queryByText(/正在加载/) ? '加载占位' : '没有列表';
  }
  const texts = within(list)
    .queryAllByRole('listitem')
    .map((item) => item.textContent);
  const first = texts[0] ?? '';
  const query = first.replace(/ 建议 \d+$/, '').replace(/^热门$/, '');
  return JSON.stringify(texts) === JSON.stringify(itemsFor(query)) ? label(query) : '对不上的内容';
}

/** 包住列表的元素被标成「正在更新」：aria-busy="true"，或者透明度小于 1 */
function isDimmed(list: Element): boolean {
  for (let node: Element | null = list; node; node = node.parentElement) {
    if (node.getAttribute('aria-busy') === 'true') return true;
    const opacity = Number.parseFloat(window.getComputedStyle(node).opacity);
    if (!Number.isNaN(opacity) && opacity < 1) return true;
  }
  return false;
}

function searchBox(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="search"]');
  expect(input, '页面上应该有搜索框（SearchInput 组件，不要换成别的输入框）').not.toBeNull();
  return input!;
}

/**
 * 在 act 里做一个操作，再让出几轮事件循环，让 Promise 回调和 React 排好的渲染都跑完。
 * 用 setImmediate 让出：有的用例装了假时钟，setTimeout 不会触发。
 */
async function settle(action: () => void = () => {}): Promise<void> {
  await act(async () => {
    action();
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  });
}

async function type(value: string): Promise<void> {
  const input = searchBox();
  await settle(() => {
    fireEvent.change(input, { target: { value } });
  });
}

interface InputCommit {
  value: string;
  /** 输入框提交这个值的那一刻，列表显示的是什么 */
  list: string;
}

interface Page {
  api: FakeSuggestionsApi;
  inputCommits: InputCommit[];
  /** 页面刚打开、热门搜索还没回来的那一刻，输入框是什么样 */
  inputAtFirstLoad: string;
}

/** 输入框此刻的样子，写成学习者看得懂的话 */
function inputState(): string {
  const input = document.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) return '没有输入框';
  return isHidden(input) ? '被藏起来了' : '看得见';
}

/**
 * 每条用例重新加载被测代码，缓存不会带到下一条用例。
 * 渲染页面，回应第一次加载的请求（空关键词，显示热门搜索）。
 */
async function openPage(): Promise<Page> {
  vi.resetModules();
  const api = installFakeSuggestionsApi();
  const { SearchPage } = (await import(join(target, 'src', 'SearchPage.tsx'))) as typeof PageModule;
  const { subscribeProbe } = (await import(join(target, 'src', 'probe.ts'))) as typeof ProbeModule;
  const inputCommits: InputCommit[] = [];
  const unsubscribe = subscribeProbe((event) => {
    if (event.type === 'input') inputCommits.push({ value: event.value, list: listState() });
  });
  onTestFinished(unsubscribe);

  await settle(() => {
    render(<SearchPage />);
  });
  const inputAtFirstLoad = inputState();
  await respond(api, '');
  expect(
    `${listState()}，热门搜索请求了 ${api.count('')} 次`,
    '页面打开、第一次请求回来后，应该显示热门搜索。一直停在加载占位、请求不止一次，' +
      '多半是交给 use 的 Promise 每次渲染都是新建的：请求回来后 React 重新渲染，又发出一个新请求接着等',
  ).toBe(`${label('')}，热门搜索请求了 1 次`);
  return { api, inputCommits, inputAtFirstLoad };
}

/** 回应某个关键词还没回的请求。用了防抖的写法请求会晚一些发出，这里最多等 1.5 秒 */
async function respond(api: FakeSuggestionsApi, query: string): Promise<void> {
  if (!api.pending(query)) {
    await waitFor(
      () =>
        expect(
          api.pending(query) !== undefined,
          `输入「${query}」之后应该请求它的建议（GET /api/suggestions?q=${query}）`,
        ).toBe(true),
      { timeout: 1500 },
    );
  }
  api.pending(query)!.resolve();
  await settle();
}

test('输入框立刻显示输入的内容，等新建议时也不会被加载占位替换', async () => {
  const { inputAtFirstLoad } = await openPage();
  expect(
    inputAtFirstLoad,
    '页面刚打开、热门搜索还没回来时，输入框就应该能看见、能输入。' +
      '这时没有输入框或者输入框被藏起来，说明 Suspense 把输入框也包了进去：' +
      '第一次加载没有旧画面可保留，延后值也帮不上忙，整个边界都换成了占位',
  ).toBe('看得见');

  for (const value of ['r', 're']) {
    await type(value);
    const input = searchBox();
    expect(
      input.value,
      `输入「${value}」后、它的建议还没回来时，输入框应该已经显示「${value}」。` +
        '输入框停在旧值，通常是把 setQuery 整个放进了 startTransition：过渡里挂起时 React 保留整个旧画面，输入框也在里面',
    ).toBe(value);
    expect(
      isHidden(input) ? '被藏起来了' : '看得见',
      `输入「${value}」后、它的建议还没回来时，输入框应该一直看得见。` +
        '输入框被藏起来，说明 Suspense 把输入框也包了进去：紧急更新挂起时，整个边界换成占位',
    ).toBe('看得见');
  }
});

test('列表落后于输入：输入框先更新，列表随后自己追上，不靠任何定时器', async () => {
  const { api, inputCommits } = await openPage();
  // 从这里起定时器全是假的、一次也不推进：防抖写法的定时器永远不会触发
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const debounceHint =
    '防抖要等定时器触发才更新，停顿之前列表根本不渲染新结果，而且固定的等待时间与机器快慢无关；' +
    '延后的值不靠定时器，React 处理完紧急更新、一有空就用新值在后台渲染，新的输入还能打断它';

  await type('r');
  expect(
    api.count('r'),
    `输入「r」后，在不推进任何定时器的情况下，应该已经请求了「r」的建议。${debounceHint}`,
  ).toBeGreaterThan(0);
  api.pending('r')?.resolve();
  await settle();
  expect(
    listState(),
    `「r」的建议回来后，没有任何定时器触发，列表也应该追上输入。${debounceHint}`,
  ).toBe(label('r'));

  await type('re');
  api.pending('re')?.resolve();
  await settle();

  // 「r」的结果已经在缓存里：数据不用等，能看出列表是不是和输入框在同一次渲染里更新
  inputCommits.length = 0;
  await type('r');
  const urgent = inputCommits.find((commit) => commit.value === 'r');
  expect(
    urgent?.list,
    '从「re」删回「r」时，输入框显示「r」的那次提交里，列表应该还是「re」的旧结果，随后再换成「r」：' +
      '紧急渲染只更新输入框，列表用延后的值。实际是「r」的结果，说明列表直接用了输入值，每次按键都要等整个列表渲染完输入框才更新；' +
      '实际是加载占位，说明输入时把旧结果换掉了',
  ).toBe(label('re'));
  expect(
    listState(),
    `删回「r」后，没有任何定时器触发，列表也应该追上输入，显示「r」的结果。${debounceHint}`,
  ).toBe(label('r'));
});

test('新结果没到时，旧结果变暗并显示「结果正在更新」，追上后恢复', async () => {
  const { api } = await openPage();

  await type('r');
  const list = visibleList();
  expect(
    list ? '看得见旧列表' : listState(),
    '输入「r」后、它的建议还没回来时，旧结果应该留在页面上才能变暗（先完成「切换关键词时保留旧结果」）',
  ).toBe('看得见旧列表');
  expect(
    isDimmed(list!) ? '变暗了' : '没有变暗',
    '列表显示的是旧结果时应该变暗：给包住列表的元素加上 aria-busy="true"（样式表会把它变暗），' +
      '条件是「输入框里的值」和「列表用的值」不一样',
  ).toBe('变暗了');
  expect(
    screen.queryByText(/结果正在更新/) ? '有提示' : '没有提示',
    '列表显示的是旧结果时，页面上应该有「结果正在更新」的文字提示',
  ).toBe('有提示');

  await respond(api, 'r');
  expect(listState(), '「r」的建议回来后，列表应该换成新结果').toBe(label('r'));
  expect(
    isDimmed(visibleList()!) ? '还是暗的' : '恢复了',
    '列表追上输入后应该恢复正常亮度：aria-busy 要回到 false',
  ).toBe('恢复了');
  expect(
    screen.queryByText(/结果正在更新/) ? '还有提示' : '提示消失了',
    '列表追上输入后，「结果正在更新」的提示应该消失',
  ).toBe('提示消失了');
});

test('切换关键词时保留旧结果，不闪回加载占位', async () => {
  const { api } = await openPage();
  const hint =
    '紧急更新里挂起，React 只能把已经显示的内容换成占位；列表用延后的值（或者在过渡里更新），' +
    '挂起时 React 会保留旧画面。Suspense 的 key 随关键词变化也会闪：换了 key 就是新挂载的边界，新边界总是先显示占位';

  // 记下之后每次 DOM 变化时列表的样子：占位只闪一下又被换掉，也能被记到
  const seen = new Set<string>();
  const observer = new MutationObserver(() => seen.add(listState()));
  observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['style'] });
  onTestFinished(() => observer.disconnect());

  await type('r');
  expect(listState(), `输入「r」后、它的建议还没回来时，列表应该还显示热门搜索。${hint}`).toBe(
    label(''),
  );
  await respond(api, 'r');
  expect(listState(), '「r」的建议回来后，列表应该换成「r」的结果').toBe(label('r'));

  await type('re');
  expect(listState(), `输入「re」后、它的建议还没回来时，列表应该还显示「r」的结果。${hint}`).toBe(
    label('r'),
  );
  await respond(api, 're');
  expect(listState(), '「re」的建议回来后，列表应该换成「re」的结果').toBe(label('re'));

  const flashes = [...seen].filter((state) => state === '加载占位' || state === '没有列表');
  expect(
    flashes.length === 0 ? '一直有列表' : `中途出现过：${flashes.join('、')}`,
    `从输入「r」到「re」的结果显示出来，列表应该一直在页面上。${hint}。` +
      '防抖写法会在定时器触发时用紧急更新切换列表，新数据没到时同样闪回占位',
  ).toBe('一直有列表');
});

test('同一个关键词只请求一次：重新渲染、删回旧关键词都不会再发请求', async () => {
  const { api } = await openPage();

  await type('r');
  await respond(api, 'r');
  await type('re');
  await respond(api, 're');
  await type('r');
  await settle();
  await type('re');
  await settle();

  const counts = ['', 'r', 're']
    .map((query) => `${label(query)} ${api.count(query)} 次`)
    .join('，');
  expect(
    counts,
    '每个关键词的建议应该只请求一次。use() 每次渲染都会读一次 Promise：在渲染里直接调用 fetchSuggestions，' +
      '每次渲染都是一个新请求，React 每次都要重新等；要按关键词把 Promise 缓存起来，同一个关键词返回同一个 Promise 对象',
  ).toBe('热门搜索 1 次，「r」的建议 1 次，「re」的建议 1 次');
});

test('响应先后颠倒时，列表显示的仍是最后输入的关键词的结果', async () => {
  const { api } = await openPage();

  await type('r');
  await type('re');
  await respond(api, 're');
  expect(listState(), '「re」的建议回来后，列表应该显示「re」的结果').toBe(label('re'));

  // 防抖之类的写法可能根本没请求「r」，那就没有先后颠倒的问题
  api.pending('r')?.resolve();
  await settle();
  expect(
    listState(),
    '先发出的「r」的请求后回来时，列表应该还是「re」的结果。在 effect 里拿到响应就 setState，' +
      '晚到的旧响应会覆盖新结果；用 use 读取时，渲染用的是当前关键词的 Promise，旧响应不会显示出来',
  ).toBe(label('re'));
});
