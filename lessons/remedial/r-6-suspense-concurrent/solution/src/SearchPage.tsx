// region imports
import { Suspense, use, useDeferredValue, useState, type ReactElement } from 'react';
import { SearchInput } from './SearchInput.tsx';
import { SuggestionList, SuggestionsFallback } from './SuggestionList.tsx';
import { SuggestionsBoundary } from './SuggestionsBoundary.tsx';
import { forgetSuggestions, getSuggestions } from './suggestions.ts';
// endregion imports

// region suggestions
function Suggestions({ query }: { query: string }): ReactElement {
  // 数据没到时 use 让组件挂起，由外层的 Suspense 决定显示什么
  const items = use(getSuggestions(query));
  return <SuggestionList query={query} items={items} />;
}
// endregion suggestions

// region page
export function SearchPage(): ReactElement {
  const [query, setQuery] = useState('');
  // 紧急渲染里拿到的还是上一个值，React 空闲时再用新值在后台渲染一次
  const deferredQuery = useDeferredValue(query);
  const stale = query !== deferredQuery;

  return (
    <section className="search">
      <SearchInput value={query} onChange={setQuery} />
      <p className="search__status" role="status">
        {stale ? '结果正在更新……' : ''}
      </p>
      <div className="search__results" aria-busy={stale}>
        <SuggestionsBoundary
          resetKey={deferredQuery}
          onRetry={() => forgetSuggestions(deferredQuery)}
        >
          <Suspense fallback={<SuggestionsFallback />}>
            <Suggestions query={deferredQuery} />
          </Suspense>
        </SuggestionsBoundary>
      </div>
    </section>
  );
}
// endregion page
