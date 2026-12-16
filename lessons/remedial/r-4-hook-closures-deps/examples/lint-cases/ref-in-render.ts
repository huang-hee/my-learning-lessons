// 渲染期间写 ref.current：react-hooks/refs 会报错。行为上的后果见判题「回调总是页面上正显示的那次渲染传进来的」
import { useEffect, useRef } from 'react';

// region hook
export function useInterval(callback: () => void, delay: number): void {
  const saved = useRef(callback);
  // eslint-disable-next-line react-hooks/refs -- 故意留给 examples/lint-hooks.mjs 演示
  saved.current = callback;

  useEffect(() => {
    const id = setInterval(() => saved.current(), delay);
    return () => clearInterval(id);
  }, [delay]);
}
// endregion hook
