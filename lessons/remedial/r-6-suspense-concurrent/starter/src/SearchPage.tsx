import { useEffect, useState, type ReactElement } from 'react';
import { SearchInput } from './SearchInput.tsx';
import { SuggestionList, SuggestionsFallback } from './SuggestionList.tsx';
import { fetchSuggestions } from './suggestions.ts';

/**
 * 起始版本：在 effect 里请求建议，新结果到之前显示加载占位。按课文「动手写」把它改成：
 * 1. 用 Suspense 和 use 读取建议，Promise 按关键词缓存；
 * 2. 列表用 useDeferredValue 延后的值，输入时保留旧结果；
 * 3. 新结果没到时旧结果变暗，并显示「结果正在更新」。
 */
// region starter
export function SearchPage(): ReactElement {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<string[] | null>(null);

  useEffect(() => {
    void fetchSuggestions(query).then(setItems);
  }, [query]);

  function handleChange(value: string) {
    setQuery(value);
    setItems(null); // 新关键词的结果到之前，先显示加载占位
  }

  return (
    <section className="search">
      <SearchInput value={query} onChange={handleChange} />
      <p className="search__status" role="status" />
      <div className="search__results">
        {items === null ? <SuggestionsFallback /> : <SuggestionList query={query} items={items} />}
      </div>
    </section>
  );
}
// endregion starter
