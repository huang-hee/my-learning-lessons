import { useFullTextSearch, type MatchResult } from '@rspress/core/theme';
import { useEffect, useSyncExternalStore } from 'react';

/**
 * 对框架搜索能力（useFullTextSearch）的一层封装：
 * - 索引只初始化一次：宿主组件在第一次打开搜索时挂载，之后一直保留，关闭再打开不会重新下载索引；
 * - 加载超时给出明确状态，框架初始化失败只打日志、不通知调用方，所以用超时兜底；
 * - 搜索面板只依赖这里的状态和 search 函数，框架接口变化时只改这一个文件。
 */
export type SearchEngineStatus = 'loading' | 'ready' | 'unavailable';

export interface SearchEngine {
  status: SearchEngineStatus;
  search?: (keyword: string, limit?: number) => Promise<MatchResult>;
}

export const SEARCH_INIT_TIMEOUT_MS = 10_000;

let engine: SearchEngine = { status: 'loading' };
const listeners = new Set<() => void>();

function setEngine(next: SearchEngine) {
  if (next.status === engine.status && next.search === engine.search) return;
  engine = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useSearchEngine(): SearchEngine {
  return useSyncExternalStore(
    subscribe,
    () => engine,
    () => engine,
  );
}

/** 只挂载一次的宿主：持有框架的搜索实例，把状态同步到模块级 store */
export function SearchEngineHost() {
  const { initialized, search } = useFullTextSearch();

  useEffect(() => {
    if (initialized) setEngine({ status: 'ready', search });
  }, [initialized, search]);

  useEffect(() => {
    if (initialized) return;
    const timer = window.setTimeout(() => {
      if (engine.status === 'loading') setEngine({ status: 'unavailable' });
    }, SEARCH_INIT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [initialized]);

  return null;
}
