// 同一个慢列表、同一串按键，换五种写法，量「按键到输入框更新」等了多久、列表渲染了几次。
// 在课程目录 lessons/remedial/r-6-suspense-concurrent 下运行：node examples/typing-lag.mjs

import { burn, mount, sleep, typeInto } from './dom.mjs';
import {
  createElement as h,
  memo,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';

const WORD = 'suspense';
const KEY_INTERVAL_MS = 50; // 每 50 毫秒按一个键，正常打字的速度
const ITEMS = 200;
const ITEM_MS = 1; // 每条 1 毫秒，整个列表约 200 毫秒

/** 这一幕的记录：每个值「本该」在什么时候输入、输入框什么时候提交了它、列表提交了哪些值 */
let record;

// region slow-list
function Item({ text }) {
  burn(ITEM_MS); // 每条都慢一点：React 可以在两条之间停下来
  return h('li', null, text);
}

function SlowList({ query }) {
  useLayoutEffect(() => {
    record.listCommits.push({ query, at: performance.now() });
  });
  return h(
    'ul',
    null,
    Array.from({ length: ITEMS }, (_, i) => h(Item, { key: i, text: `${query} ${i}` })),
  );
}
const MemoList = memo(SlowList);

function OneBigBlock({ query }) {
  burn(ITEM_MS * ITEMS); // 同样 200 毫秒，但全在一个组件里：中间没有能停下来的地方
  useLayoutEffect(() => {
    record.listCommits.push({ query, at: performance.now() });
  });
  return h('p', null, query);
}
const MemoBlock = memo(OneBigBlock);
// endregion slow-list

function Input({ value, onChange }) {
  useLayoutEffect(() => {
    const planned = record.plannedAt.get(value);
    if (planned !== undefined) record.lags.push(performance.now() - planned);
  }, [value]);
  return h('input', { value, onChange: (event) => onChange(event.target.value) });
}

function useDebouncedValue(value, delayMs) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

// region pages
/** 每种写法返回「列表拿到的值」和用哪个列表组件。这些函数在 Page 渲染时调用，相当于自定义 Hook */
const pages = {
  '① 列表直接用输入值': (query) => [query, MemoList],
  '② 防抖 300 毫秒': (query) => [useDebouncedValue(query, 300), MemoList],
  '③ 延后值，列表用 memo 包住': (query) => [useDeferredValue(query), MemoList],
  '④ 延后值，列表没有 memo': (query) => [useDeferredValue(query), SlowList],
  '⑤ 延后值，但慢在一个组件里': (query) => [useDeferredValue(query), MemoBlock],
};

function makePage(useListValue) {
  return function Page() {
    const [query, setQuery] = useState('');
    const [listQuery, List] = useListValue(query);
    return h(
      'div',
      null,
      h(Input, { value: query, onChange: setQuery }),
      h(List, { query: listQuery }),
    );
  };
}
// endregion pages

const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const ms = (value) => `${Math.round(value)} 毫秒`;

for (const [title, useListValue] of Object.entries(pages)) {
  record = { plannedAt: new Map(), lags: [], listCommits: [] };
  const { container, unmount } = mount(h(makePage(useListValue)));
  await sleep(500); // 等第一次渲染完成
  record.listCommits.length = 0;
  const input = container.querySelector('input');

  // 按计划的时刻依次按键。主线程被占着时按键只能排队，等待的时间也算进「按键到输入框更新」
  const start = performance.now() + 20;
  for (let i = 1; i <= WORD.length; i += 1) {
    record.plannedAt.set(WORD.slice(0, i), start + KEY_INTERVAL_MS * (i - 1));
  }
  for (const [value, plannedAt] of record.plannedAt) {
    const wait = plannedAt - performance.now();
    if (wait > 0) await sleep(wait);
    typeInto(input, value);
  }
  await sleep(1500);

  const lastKeyAt = record.plannedAt.get(WORD);
  const final = record.listCommits.find((commit) => commit.query === WORD);
  console.log(title);
  console.log(
    `   按键到输入框更新：平均 ${ms(average(record.lags))}，最长 ${ms(Math.max(...record.lags))}`,
  );
  console.log(
    `   列表提交了 ${record.listCommits.length} 次（${WORD.length} 次按键）：` +
      record.listCommits.map((commit) => commit.query || '（空）').join('、'),
  );
  console.log(`   最后一次按键到列表显示「${WORD}」：${ms(final.at - lastKeyAt)}`);
  unmount();
}
