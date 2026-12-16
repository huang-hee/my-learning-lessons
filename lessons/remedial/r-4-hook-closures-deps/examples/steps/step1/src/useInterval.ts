import { useEffect, useEffectEvent } from 'react';

// region hook
/** 每隔 delay 毫秒调用一次 callback；callback 每次渲染都可以换新，计时不受影响 */
export function useInterval(callback: () => void, delay: number): void {
  // Effect Event：effect 里调用它时，执行的总是最近一次提交的那个 callback
  const onTick = useEffectEvent(callback);

  useEffect(() => {
    const id = setInterval(() => onTick(), delay);
    return () => clearInterval(id);
  }, [delay]); // 只有 delay 变了才重新开始计时
}
// endregion hook
