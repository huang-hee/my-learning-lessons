// region imports
import { Suspense, use, useState, type ReactElement } from 'react';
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

  return (
    <section className="search">
      <SearchInput value={query} onChange={setQuery} />
      <p className="search__status" role="status" />
      <div className="search__results">
        <SuggestionsBoundary resetKey={query} onRetry={() => forgetSuggestions(query)}>
          <Suspense fallback={<SuggestionsFallback />}>
            <Suggestions query={query} />
          </Suspense>
        </SuggestionsBoundary>
      </div>
    </section>
  );
}
// endregion page
