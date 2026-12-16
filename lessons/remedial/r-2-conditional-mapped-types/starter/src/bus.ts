// 类型安全的事件总线：按事件名或「前缀.*」订阅，回调参数的类型由订阅的写法推断出来。
// 起始版本：只能按完整的事件名订阅，once 和取消订阅都没做，回调参数是全部事件的联合。
// 按课文「动手写」补全。

// region starter
export type Handler<E> = (event: E) => void;
export type Unsubscribe = () => void;

export interface Bus<E extends { type: string }> {
  on(pattern: string, handler: Handler<E>): Unsubscribe;
  once(pattern: string, handler: Handler<E>): Unsubscribe;
  emit(event: E): void;
}

export function createBus<E extends { type: string }>(): Bus<E> {
  const handlers = new Map<string, Handler<E>[]>();

  function on(pattern: string, handler: Handler<E>): Unsubscribe {
    handlers.set(pattern, [...(handlers.get(pattern) ?? []), handler]);
    return () => {};
  }

  function emit(event: E): void {
    for (const handler of handlers.get(event.type) ?? []) handler(event);
  }

  return { on, once: on, emit };
}
// endregion starter
