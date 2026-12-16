import { createContext, memo, use, useLayoutEffect, type ReactElement } from 'react';
import { emitProbe } from './probe.ts';

/** 每条建议渲染时额外花的毫秒数，示例页用它模拟慢列表；判题里是 0 */
export const ItemCostContext = createContext(0);

/** 同步地占住主线程 ms 毫秒，模拟一个渲染很慢的组件 */
function burn(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // 什么也不做，只是不让出主线程
  }
}

function SuggestionItem({ text }: { text: string }): ReactElement {
  burn(use(ItemCostContext));
  return <li className="suggestions__item">{text}</li>;
}

export interface SuggestionListProps {
  /** 这份结果对应的关键词 */
  query: string;
  items: string[];
}

// region suggestion-list
/**
 * 建议列表。用 memo 包住：父组件因为输入框变化重新渲染时，
 * 只要 query 和 items 没变，这个慢列表就整个跳过。已经写好，不用改。
 */
export const SuggestionList = memo(function SuggestionList({
  query,
  items,
}: SuggestionListProps): ReactElement {
  useLayoutEffect(() => {
    emitProbe({ type: 'list', query });
  }, [query]);

  return (
    <ul className="suggestions" aria-label={query === '' ? '热门搜索' : `「${query}」的搜索建议`}>
      {items.length === 0 && <li className="suggestions__empty">没有匹配的建议</li>}
      {items.map((item) => (
        <SuggestionItem key={item} text={item} />
      ))}
    </ul>
  );
});
// endregion suggestion-list

/** 第一次加载建议时显示的占位 */
export function SuggestionsFallback(): ReactElement {
  return (
    <p className="suggestions-fallback" role="status">
      正在加载建议……
    </p>
  );
}
