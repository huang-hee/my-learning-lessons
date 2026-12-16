import { memo, useDeferredValue, useState } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

// region question
function SlowList({ query }: { query: string }) {
  trace(query); // 记下每次渲染时拿到的 query
  // ……假设这里要渲染几千行，一次要 200 毫秒
  return <p>结果：{query}</p>;
}

export function SearchPage() {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <SlowList query={deferredQuery} />
    </>
  );
}
// endregion question

// 对照：用 memo 包住 SlowList
const MemoSlowList = memo(SlowList);

export function SearchPageWithMemo() {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <MemoSlowList query={deferredQuery} />
    </>
  );
}
