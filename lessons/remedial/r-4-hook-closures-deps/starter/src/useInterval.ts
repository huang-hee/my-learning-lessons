import { useEffect } from 'react';

// region hook
/** 每隔 delay 毫秒调用一次 callback；callback 每次渲染都可以换新，计时不受影响 */
export function useInterval(callback: () => void, delay: number): void {
  useEffect(() => {
    const id = setInterval(callback, delay);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 起始代码留着的问题，课文用 examples/lint-hooks.mjs 看这条提示
  }, []);
}
// endregion hook
