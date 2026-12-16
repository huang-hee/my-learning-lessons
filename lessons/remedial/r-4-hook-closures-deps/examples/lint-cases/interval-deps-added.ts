// 按 exhaustive-deps 的提示把 callback 加进依赖：ESLint 不再提示，计时器却会被每次渲染打断
import { useEffect } from 'react';

// region hook
export function useInterval(callback: () => void, delay: number): void {
  useEffect(() => {
    const id = setInterval(callback, delay);
    return () => clearInterval(id);
  }, [callback, delay]);
}
// endregion hook
