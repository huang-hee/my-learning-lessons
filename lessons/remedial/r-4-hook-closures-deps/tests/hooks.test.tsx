import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { startTransition, Suspense, use, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type * as DebouncedModule from '../solution/src/useDebouncedValue.ts';
import type * as ListenerModule from '../solution/src/useEventListener.ts';
import type * as IntervalModule from '../solution/src/useInterval.ts';
import type * as RequestModule from '../solution/src/useLatestRequest.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const load = (name: string) => import(join(target, 'src', name));
const { useInterval } = (await load('useInterval.ts')) as typeof IntervalModule;
const { useEventListener } = (await load('useEventListener.ts')) as typeof ListenerModule;
const { useDebouncedValue } = (await load('useDebouncedValue.ts')) as typeof DebouncedModule;
const { useLatestRequest } = (await load('useLatestRequest.ts')) as typeof RequestModule;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/**
 * 用假时钟往前拨。每次拨 100 毫秒、各包一层 act：act 会把作用域里的更新攒到最后才渲染，
 * 一口气拨过好几次触发，中间就没有重新渲染，和浏览器里不一样
 */
function advance(ms: number) {
  for (let left = ms; left > 0; left -= 100) {
    act(() => {
      vi.advanceTimersByTime(Math.min(100, left));
    });
  }
}

// region interval-tests
test('useInterval：回调总是页面上正显示的那次渲染传进来的', async () => {
  vi.useFakeTimers();
  const counter = renderHook(() => {
    const [count, setCount] = useState(0);
    // 故意不用函数式更新：只有每次执行的都是最新的回调，count 才能一直往上加
    useInterval(() => setCount(count + 1), 1000);
    return count;
  });
  advance(3000);
  expect(
    counter.result.current,
    '每秒加 1，3 秒后应该是 3。停在 1，说明计时器一直在调用第一次渲染时的回调，它看到的 count 永远是 0',
  ).toBe(3);
  cleanup();

  // 过渡里有组件挂起时，React 会丢掉这次渲染，页面保持原样
  const seen: string[] = [];
  function Ticker({ label }: { label: string }) {
    useInterval(() => seen.push(label), 1000);
    return <p>{label}</p>;
  }
  function Page() {
    const [label, setLabel] = useState('A');
    return (
      <Suspense fallback={<p>加载中</p>}>
        <button type="button" onClick={() => startTransition(() => setLabel('B'))}>
          换成 B
        </button>
        <Ticker label={label} />
        <Pending when={label === 'B'} />
      </Suspense>
    );
  }
  render(<Page />);
  await act(async () => {
    screen.getByRole('button', { name: '换成 B' }).click();
    await Promise.resolve();
  });
  advance(1000);
  expect(screen.getByRole('paragraph').textContent, '过渡里有组件挂起，页面应该还显示 A').toBe('A');
  expect(
    seen,
    '页面上还是 A，回调却读到了 B：B 那次渲染被 React 丢弃了，没有显示出来。在渲染期间写 ref.current 会把没显示的回调存进去，要在 effect 里更新 ref，或者用 useEffectEvent',
  ).toEqual(['A']);
});

/** 一直挂起的组件：读一个永远不会完成的 Promise */
const never = new Promise<never>(() => {});
function Pending({ when }: { when: boolean }) {
  if (when) use(never);
  return null;
}

test('useInterval：只有 delay 变了才重新计时，组件重新渲染不会打断计时', () => {
  vi.useFakeTimers();
  let ticks = 0;
  const hook = renderHook(
    ({ delay, version }: { delay: number; version: number }) => {
      // 每次渲染都传一个新的箭头函数，和组件里的常见写法一样
      useInterval(() => {
        ticks += 1;
      }, delay);
      return version;
    },
    { initialProps: { delay: 1000, version: 0 } },
  );
  // 每 300 毫秒重新渲染一次，比 1 秒的间隔更频繁
  for (let version = 1; version <= 10; version += 1) {
    advance(300);
    hook.rerender({ delay: 1000, version });
  }
  expect(
    ticks,
    '间隔 1 秒，3 秒内应该执行 3 次。次数是 0，说明每次重新渲染都清掉了计时器重新开始，回调永远等不到 1 秒',
  ).toBe(3);

  ticks = 0;
  hook.rerender({ delay: 500, version: 11 });
  advance(1000);
  expect(ticks, 'delay 改成 500 后，1 秒内应该执行 2 次：delay 变了要按新的间隔重新计时').toBe(2);
});
// endregion interval-tests

// region listener-tests
test('useEventListener：卸载或换了监听目标、事件类型后，旧的监听被移除', () => {
  const calls: string[] = [];
  const panel = new EventTarget();
  const start: { target: EventTarget; type: string } = { target: window, type: 'keydown' };
  const hook = renderHook(
    ({ target, type }) => useEventListener(target, type, (event) => calls.push(event.type)),
    { initialProps: start },
  );
  window.dispatchEvent(new Event('keydown'));
  expect(calls, '一开始应该能收到 window 上的 keydown').toEqual(['keydown']);

  hook.rerender({ target: window, type: 'keyup' });
  window.dispatchEvent(new Event('keydown'));
  expect(calls, '事件类型换成 keyup 后，不应该再收到 keydown：换之前要移除旧的监听').toEqual([
    'keydown',
  ]);

  hook.rerender({ target: panel, type: 'keyup' });
  window.dispatchEvent(new Event('keyup'));
  expect(calls, '监听目标从 window 换成别的对象后，不应该再收到 window 上的事件').toEqual([
    'keydown',
  ]);

  hook.unmount();
  panel.dispatchEvent(new Event('keyup'));
  expect(calls, '组件卸载后，不应该再收到任何事件：effect 要返回移除监听的清理函数').toEqual([
    'keydown',
  ]);
});

test('useEventListener：处理函数用的是最新一次渲染传进来的', () => {
  const seen: string[] = [];
  const hook = renderHook(
    ({ draft }: { draft: string }) => useEventListener(window, 'keydown', () => seen.push(draft)),
    { initialProps: { draft: '你' } },
  );
  hook.rerender({ draft: '你好' });
  window.dispatchEvent(new Event('keydown'));
  expect(
    seen,
    '输入框里已经是「你好」，按键时处理函数应该读到「你好」。读到「你」，说明注册的一直是第一次渲染时的处理函数',
  ).toEqual(['你好']);
});
// endregion listener-tests

// region debounce-tests
test('useDebouncedValue：值连续变化时，停下 delay 毫秒后才更新，中间的值不会出现', () => {
  vi.useFakeTimers();
  const shown: string[] = [];
  const hook = renderHook(
    ({ value }: { value: string }) => {
      const debounced = useDebouncedValue(value, 300);
      return debounced;
    },
    { initialProps: { value: '' } },
  );
  const record = () => {
    if (shown.at(-1) !== hook.result.current) shown.push(hook.result.current);
  };
  record();
  for (const value of ['a', 'ag', 'age', 'agen', 'agent']) {
    hook.rerender({ value });
    advance(100); // 每 100 毫秒输入一个字，比 300 毫秒快
    record();
  }
  advance(1000);
  record();
  expect(
    shown,
    '连续输入期间应该一直是空字符串，停下 300 毫秒后直接变成「agent」。出现了中间值，说明值变化时没有清掉上一个定时器',
  ).toEqual(['', 'agent']);
});

test('useDebouncedValue：组件卸载后，还没到点的定时器被清掉', () => {
  vi.useFakeTimers();
  const hook = renderHook(({ value }: { value: string }) => useDebouncedValue(value, 300), {
    initialProps: { value: '' },
  });
  hook.rerender({ value: 'agent' });
  const pending = vi.getTimerCount();
  hook.unmount();
  expect(
    vi.getTimerCount(),
    `卸载前有 ${pending} 个定时器在等着触发，卸载后应该一个都不剩：effect 要返回清掉定时器的清理函数`,
  ).toBe(0);
});
// endregion debounce-tests

// region request-tests
/** 可控的加载函数：每次调用记下一个请求，由测试决定什么时候返回什么 */
function fakeLoader() {
  const requests: { key: string; signal: AbortSignal; resolve: (data: string) => void }[] = [];
  const loader = (key: string, signal: AbortSignal) =>
    new Promise<string>((resolve) => {
      // 不理会 signal：模拟响应已经在路上，中断来不及阻止它返回
      requests.push({ key, signal, resolve });
    });
  return { requests, loader };
}

test('useLatestRequest：先发的请求后返回时，不会覆盖后发请求的结果', async () => {
  const { requests, loader } = fakeLoader();
  const hook = renderHook(({ query }: { query: string }) => useLatestRequest(query, loader), {
    initialProps: { query: 'a' },
  });
  hook.rerender({ query: 'ag' });
  expect(
    requests.map((request) => request.key),
    '关键词变了应该发出新的请求',
  ).toEqual(['a', 'ag']);

  // 后发的先返回，先发的后返回
  await act(async () => {
    requests[1]!.resolve('「ag」的结果');
    await Promise.resolve();
  });
  await act(async () => {
    requests[0]!.resolve('「a」的结果');
    await Promise.resolve();
  });
  expect(
    hook.result.current.data,
    '关键词已经是「ag」，晚到的「a」的结果应该被丢掉。显示成「a」的结果，说明请求返回时没有检查它是不是最新的那一个',
  ).toBe('「ag」的结果');
  expect(hook.result.current.loading, '当前关键词的结果已经回来，不应该还在加载').toBe(false);
});

test('useLatestRequest：关键词变了或组件卸载时，中断还没返回的请求', () => {
  const { requests, loader } = fakeLoader();
  const hook = renderHook(({ query }: { query: string }) => useLatestRequest(query, loader), {
    initialProps: { query: 'a' },
  });
  hook.rerender({ query: 'ag' });
  expect(
    requests[0]!.signal.aborted,
    '关键词从「a」换成「ag」后，「a」的请求应该被中断：effect 的清理函数里调用 abort()',
  ).toBe(true);

  hook.unmount();
  expect(requests[1]!.signal.aborted, '组件卸载后，还没返回的「ag」的请求也应该被中断').toBe(true);
});
test('useLatestRequest：调用方每次渲染都传一个新的加载函数，关键词不变就不会重新请求', () => {
  let requests = 0;
  const hook = renderHook(
    ({ version }: { version: number }) =>
      // 内联的加载函数：每次渲染都是新的，和组件里常见的写法一样
      useLatestRequest('agent', (key: string) => {
        requests += 1;
        return new Promise<string>(() => {
          void key;
          void version;
        });
      }),
    { initialProps: { version: 0 } },
  );
  for (let version = 1; version <= 3; version += 1) hook.rerender({ version });
  expect(
    requests,
    '关键词一直是「agent」，渲染了 4 次也只该请求 1 次。请求次数跟着渲染次数涨，说明加载函数进了依赖：调用方传内联函数时，每次渲染都会重新请求，请求返回引起的渲染又会再请求，停不下来',
  ).toBe(1);
});
// endregion request-tests
