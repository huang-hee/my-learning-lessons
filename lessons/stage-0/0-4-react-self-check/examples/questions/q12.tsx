import { Suspense, use } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

function fetchSuggestions(query: string): Promise<string[]> {
  trace(`请求 ${query}`);
  return new Promise((resolve) =>
    setTimeout(() => resolve([`${query} 教程`, `${query} 示例`]), 20),
  );
}

// region question
// fetchSuggestions(query) 每次调用都发一个新请求，返回一个新的 Promise
function Suggestions({ query }: { query: string }) {
  const items = use(fetchSuggestions(query));
  return (
    <ul>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

export function SearchPanel() {
  return (
    <Suspense fallback={<p>加载中</p>}>
      <Suggestions query="react" />
    </Suspense>
  );
}
// endregion question
