import { useEffect, useState } from 'react';

// region hook
/** value 停止变化 delay 毫秒后，才返回新的 value */
export function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    setTimeout(() => setDebounced(value), delay);
  }, [value, delay]);

  return debounced;
}
// endregion hook
