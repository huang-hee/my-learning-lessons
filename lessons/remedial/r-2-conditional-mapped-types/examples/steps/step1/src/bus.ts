// 类型安全的事件总线：按事件名或「前缀.*」订阅，回调参数的类型由订阅的写法推断出来。
// 第 1 步：运行行为补全（通配、once、取消订阅），类型还是起始版本的写法。

// region bus-types
export type Handler<E> = (event: E) => void;
export type Unsubscribe = () => void;

export interface Bus<E extends { type: string }> {
  on(pattern: string, handler: Handler<E>): Unsubscribe;
  once(pattern: string, handler: Handler<E>): Unsubscribe;
  emit(event: E): void;
}
// endregion bus-types

// region matches
/** 'tool.*' 匹配 tool. 开头的事件名（不匹配 tools.listed）；其余写法要求完全相同 */
function matches(pattern: string, type: string): boolean {
  return pattern.endsWith('.*') ? type.startsWith(pattern.slice(0, -1)) : pattern === type;
}
// endregion matches

// region create-bus
export function createBus<E extends { type: string }>(): Bus<E> {
  const listeners = new Set<{ pattern: string; handler: Handler<E> }>();

  function on(pattern: string, handler: Handler<E>): Unsubscribe {
    const listener = { pattern, handler };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function once(pattern: string, handler: Handler<E>): Unsubscribe {
    const off = on(pattern, (event) => {
      off();
      handler(event);
    });
    return off;
  }

  function emit(event: E): void {
    // 先复制一份：回调里取消订阅或新增订阅，不影响这一次分发
    for (const listener of [...listeners]) {
      if (matches(listener.pattern, event.type)) listener.handler(event);
    }
  }

  return { on, once, emit };
}
// endregion create-bus
