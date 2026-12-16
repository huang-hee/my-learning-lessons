import { useEffect, useState } from 'react';

/** 模拟搜索接口：「a」100 毫秒后返回，其他 20 毫秒 */
function fetchResults(query: string): Promise<string[]> {
  return new Promise((resolve) => {
    setTimeout(() => resolve([`「${query}」的结果`]), query === 'a' ? 100 : 20);
  });
}

// region question
// fetchResults(query) 发请求，返回结果数组的 Promise
export function useSearch(query: string) {
  const [results, setResults] = useState<string[]>([]);

  useEffect(() => {
    void fetchResults(query).then(setResults);
  }, [query]);

  return results;
}
// endregion question
