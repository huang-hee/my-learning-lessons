import { Suspense, use, useEffect, useState, type ReactElement } from 'react';
import { SearchInput } from '../SearchInput.tsx';
import { SuggestionList, SuggestionsFallback } from '../SuggestionList.tsx';
import { demoSuggestions } from './demoSuggestions.ts';

export const DEBOUNCE_MS = 300;

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function Suggestions({ query }: { query: string }): ReactElement {
  return <SuggestionList query={query} items={use(demoSuggestions(query))} />;
}

/** 对比用：列表用防抖后的值，停止输入 300 毫秒后才在紧急渲染里渲染列表 */
export function DebouncedSearch(): ReactElement {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, DEBOUNCE_MS);
  const waiting = query !== debouncedQuery;
  return (
    <section className="search">
      <SearchInput value={query} onChange={setQuery} />
      <p className="search__status" role="status">
        {waiting ? '等你停下来……' : ''}
      </p>
      <div className="search__results" aria-busy={waiting}>
        <Suspense fallback={<SuggestionsFallback />}>
          <Suggestions query={debouncedQuery} />
        </Suspense>
      </div>
    </section>
  );
}
