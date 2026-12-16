// useEffectEvent 返回的函数放进依赖、或者交给别的 Hook：ESLint 都会报错
import { useEffect, useEffectEvent } from 'react';
import { useEventListener } from '../../solution/src/useEventListener.ts';

// region hook
export function useAutoSave(draft: string, save: (draft: string) => void): void {
  const onSave = useEffectEvent(() => save(draft));

  useEffect(() => {
    const id = setInterval(() => onSave(), 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 故意留给 examples/lint-hooks.mjs 演示
  }, [onSave]);

  // eslint-disable-next-line react-hooks/rules-of-hooks -- 故意留给 examples/lint-hooks.mjs 演示
  useEventListener(window, 'beforeunload', onSave);
}
// endregion hook
