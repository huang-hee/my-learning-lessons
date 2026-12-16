import { useEffect } from 'react';

// region hook
/** 在 target 上监听 type 事件；target 为 null 时不监听 */
export function useEventListener(
  target: EventTarget | null,
  type: string,
  handler: (event: Event) => void,
): void {
  useEffect(() => {
    target?.addEventListener(type, handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 起始代码留着的问题，课文用 examples/lint-hooks.mjs 看这条提示
  }, [type]);
}
// endregion hook
