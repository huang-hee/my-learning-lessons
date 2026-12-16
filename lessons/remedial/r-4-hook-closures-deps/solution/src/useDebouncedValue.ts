import { useEffect, useState } from 'react';

// region hook
/** value 停止变化 delay 毫秒后，才返回新的 value */
export function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    // value 又变了、或者组件卸载时，清掉还没到点的定时器
    return () => clearTimeout(id);
  }, [value, delay]);

  return debounced;
}
// endregion hook
