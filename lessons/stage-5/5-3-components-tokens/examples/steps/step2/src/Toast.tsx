import { createContext, use, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

const ToastContext = createContext<(message: string) => void>(() => {
  throw new Error('useToast 要在 ToastProvider 里面使用');
});

/** 返回一个函数，调用它就显示一条消息 */
export function useToast(): (message: string) => void {
  return use(ToastContext);
}

export function ToastProvider({
  duration = 6000,
  children,
}: {
  duration?: number;
  children: ReactNode;
}): ReactElement {
  const [message, setMessage] = useState('');

  function show(next: string) {
    setMessage(next);
    window.setTimeout(() => setMessage(''), duration);
  }

  return (
    <ToastContext value={show}>
      {children}
      {message && (
        <div className="toast" data-visible="true">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage('')}>
            关闭
          </button>
        </div>
      )}
    </ToastContext>
  );
}
