import { useEffect, useEffectEvent } from 'react';

// region hook
/** 在 target 上监听 type 事件；target 为 null 时不监听 */
export function useEventListener(
  target: EventTarget | null,
  type: string,
  handler: (event: Event) => void,
): void {
  const onEvent = useEffectEvent(handler);

  useEffect(() => {
    if (target === null) return;
    // 注册和移除要用同一个函数对象，所以先存进变量
    const listener = (event: Event) => onEvent(event);
    target.addEventListener(type, listener);
    return () => target.removeEventListener(type, listener);
  }, [target, type]);
}
// endregion hook
