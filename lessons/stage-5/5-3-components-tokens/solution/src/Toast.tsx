// #region toast-api
import { createContext, use, useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

const ToastContext = createContext<(message: string) => void>(() => {
  throw new Error('useToast 要在 ToastProvider 里面使用');
});

/** 返回一个函数，调用它就显示一条消息 */
export function useToast(): (message: string) => void {
  return use(ToastContext);
}
// #endregion toast-api

// #region toast-provider
export function ToastProvider({
  duration = 6000,
  children,
}: {
  duration?: number;
  children: ReactNode;
}): ReactElement {
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [paused, setPaused] = useState(false);
  const cameFrom = useRef<Element | null>(null);

  const show = useCallback((message: string) => {
    // 编号每次都变：内容相同的消息也会换一个新节点，读屏才会再念一遍
    setToast((previous) => ({ id: (previous?.id ?? 0) + 1, message }));
  }, []);

  useEffect(() => {
    if (!toast || paused) return;
    const timer = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(timer);
  }, [toast, paused, duration]);

  function dismiss() {
    setToast(null);
    setPaused(false);
    // 关闭按钮马上要从页面上消失，焦点先还给来之前的控件
    if (cameFrom.current instanceof HTMLElement) cameFrom.current.focus();
  }

  // #endregion toast-provider

  // #region toast-view
  return (
    <ToastContext value={show}>
      {children}
      <div
        className="toast"
        data-visible={toast !== null}
        onPointerEnter={() => setPaused(true)}
        onPointerLeave={(event) => setPaused(event.currentTarget.contains(document.activeElement))}
        onFocus={(event) => {
          setPaused(true);
          cameFrom.current = event.relatedTarget;
        }}
        onBlur={() => setPaused(false)}
      >
        {/* 播报区域一直在页面里，消息来了只换里面的内容 */}
        <div role="status">{toast && <span key={toast.id}>{toast.message}</span>}</div>
        {toast && (
          <button type="button" onClick={dismiss}>
            关闭
          </button>
        )}
      </div>
    </ToastContext>
  );
}
// #endregion toast-view
