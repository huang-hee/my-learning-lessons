import { Suspense, use, useState, type ReactElement } from 'react';
import { SearchInput } from '../SearchInput.tsx';
import { SuggestionList, SuggestionsFallback } from '../SuggestionList.tsx';
import { demoSuggestions } from './demoSuggestions.ts';

function Suggestions({ query }: { query: string }): ReactElement {
  return <SuggestionList query={query} items={use(demoSuggestions(query))} />;
}

/** 对比用：列表直接用输入值，每次按键都在紧急渲染里渲染整个列表 */
export function DirectSearch(): ReactElement {
  const [query, setQuery] = useState('');
  return (
    <section className="search">
      <SearchInput value={query} onChange={setQuery} />
      <p className="search__status" role="status" />
      <div className="search__results">
        <Suspense fallback={<SuggestionsFallback />}>
          <Suggestions query={query} />
        </Suspense>
      </div>
    </section>
  );
}
