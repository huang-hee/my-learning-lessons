import { createContext, useContext, useMemo, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

const ToastContext = createContext<((message: string) => void) | undefined>(undefined);

export function useToast(): (message: string) => void {
  const show = useContext(ToastContext);
  if (!show) throw new Error('缺少 ToastProvider');
  return show;
}

// 计时器放在 ref 里手动启停，消息可以同时有好几条
export function ToastProvider({
  duration = 6000,
  children,
}: {
  duration?: number;
  children: ReactNode;
}): ReactElement {
  const [messages, setMessages] = useState<{ id: number; text: string }[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const before = useRef<HTMLElement | null>(null);
  const lastId = useRef(0);

  const api = useMemo(() => {
    const stop = () => window.clearTimeout(timer.current);
    const start = () => {
      stop();
      timer.current = window.setTimeout(() => setMessages([]), duration);
    };
    return {
      stop,
      start,
      show: (text: string) => {
        const id = ++lastId.current;
        setMessages((list) => [...list, { id, text }]);
        start();
      },
    };
  }, [duration]);

  return (
    <ToastContext.Provider value={api.show}>
      {children}
      <div
        className="toast"
        data-visible={messages.length > 0}
        onMouseEnter={api.stop}
        onMouseLeave={api.start}
        onFocusCapture={(event) => {
          api.stop();
          if (!event.currentTarget.contains(event.relatedTarget)) {
            before.current = event.relatedTarget as HTMLElement | null;
          }
        }}
        onBlurCapture={api.start}
      >
        <ul aria-live="polite">
          {messages.map(({ id, text }) => (
            <li key={id}>{text}</li>
          ))}
        </ul>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              before.current?.focus();
              setMessages([]);
            }}
          >
            关闭
          </button>
        )}
      </div>
    </ToastContext.Provider>
  );
}
