// 类型安全的事件总线：按事件名或「前缀.*」订阅，回调参数的类型由订阅的写法推断出来。
// 第 2 步：按完整事件名订阅时，回调参数推断成对应的事件；通配写法第 3 步再加。

// region bus-types
export type Handler<E> = (event: E) => void;
export type Unsubscribe = () => void;

export interface Bus<E extends { type: string }> {
  on<K extends E['type']>(type: K, handler: Handler<Extract<E, { type: K }>>): Unsubscribe;
  once<K extends E['type']>(type: K, handler: Handler<Extract<E, { type: K }>>): Unsubscribe;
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

  function on<K extends E['type']>(
    type: K,
    handler: Handler<Extract<E, { type: K }>>,
  ): Unsubscribe {
    // emit 只把匹配的事件交给 handler，这一点类型推不出来，在这里断言一次
    const listener = { pattern: type, handler: handler as Handler<E> };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function once<K extends E['type']>(
    type: K,
    handler: Handler<Extract<E, { type: K }>>,
  ): Unsubscribe {
    const off = on(type, (event) => {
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
