// 记下每个组件真正提交了几次渲染，页面读数和判题都用它。这个文件是现成的，练习里不用改。
import { useLayoutEffect } from 'react';

const counts = new Map<string, number>();

export const renderLog = {
  count: (name: string) => counts.get(name) ?? 0,
  /** 名字以 prefix 开头的加起来 */
  total(prefix: string) {
    let sum = 0;
    for (const [name, count] of counts) if (name.startsWith(prefix)) sum += count;
    return sum;
  },
  reset: () => counts.clear(),
};

export function useRenderLog(name: string) {
  // 不带依赖数组：每次提交都运行；被 memo 跳过的组件不会运行
  useLayoutEffect(() => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  });
}
