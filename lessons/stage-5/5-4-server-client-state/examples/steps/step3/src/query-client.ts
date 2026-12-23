import { QueryClient } from '@tanstack/react-query';

/** 页面和测试各自创建，不共用一个全局的 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // 数据 30 秒内直接用；读取失败重试 1 次
      queries: { staleTime: 30_000, retry: 1, retryDelay: 500 },
      mutations: { retryDelay: 500 },
    },
  });
}
